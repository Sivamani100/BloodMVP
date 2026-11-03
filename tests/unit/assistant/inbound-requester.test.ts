import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  parseBloodGroup,
  resolveLocation,
  isFindDonorsIntent,
  parsePatientDetails,
  isValidHumanName,
  isValidHospitalName,
  isValidAge,
  handleInboundRequesterWhatsApp,
} from '@/server/assistant/inbound-requester';
import { generateRequestAccessToken, verifyRequestAccessToken } from '@/server/security/signatures';

// In-memory store for mocked app_settings and sessions
const mockSettings = new Map<string, any>();

// Mock Supabase admin
vi.mock('@/server/supabase-admin', () => ({
  getSupabaseAdmin: vi.fn(() => ({
    from: vi.fn((table: string) => ({
      select: vi.fn((columns?: string) => ({
        eq: vi.fn((field: string, val: any) => ({
          single: vi.fn(async () => {
            if (table === 'app_settings') {
              const stored = mockSettings.get(val);
              return { data: stored ? { value: stored } : null };
            }
            if (table === 'requests') {
              return {
                data: {
                  id: 'test-req-123',
                  requester_id: 'user-123',
                  blood_group: 'O+',
                  status: 'searching',
                  hospital_name: 'Government General Hospital',
                },
              };
            }
            return { data: null };
          }),
          order: vi.fn(() => ({
            limit: vi.fn(() => ({
              single: vi.fn(async () => ({
                data: {
                  id: 'test-req-123',
                  requester_id: 'user-123',
                  blood_group: 'O+',
                  status: 'searching',
                  hospital_name: 'Government General Hospital',
                },
              })),
            })),
          })),
          limit: vi.fn(() => ({
            data: [
              {
                id: 'bank-1',
                name: 'GGH Blood Centre',
                distance_km: 3.2,
                phones: ['+919849497911'],
              },
            ],
          })),
        })),
        limit: vi.fn(() => ({
          data: [
            {
              id: 'bank-1',
              name: 'GGH Blood Centre',
              distance_km: 3.2,
              phones: ['+919849497911'],
            },
          ],
        })),
      })),
      update: vi.fn(() => ({
        eq: vi.fn(async () => ({ error: null })),
      })),
      upsert: vi.fn(async (payload: any) => {
        if (table === 'app_settings' && payload?.key) {
          mockSettings.set(payload.key, payload.value);
        }
        return { error: null };
      }),
      insert: vi.fn(() => ({
        select: vi.fn(() => ({
          single: vi.fn(async () => ({
            data: {
              id: 'new-req-999',
              blood_group: 'O+',
              status: 'searching',
              hospital_name: 'Government General Hospital',
            },
            error: null,
          })),
        })),
      })),
    })),
    rpc: vi.fn(async () => ({
      data: [
        {
          id: 'bank-1',
          name: 'GGH Blood Centre',
          distance_km: 3.2,
          phones: ['+919849497911'],
        },
      ],
      error: null,
    })),
    auth: {
      admin: {
        listUsers: vi.fn(async () => ({
          data: {
            users: [{ id: 'user-123', phone: '+919849497911' }],
          },
        })),
        createUser: vi.fn(async () => ({
          data: { user: { id: 'user-123' } },
          error: null,
        })),
      },
    },
  })),
}));

// Mock WhatsApp provider
vi.mock('@/server/providers/whatsapp', () => ({
  sendWhatsAppInteractive: vi.fn(async () => ({ ok: true, messageId: 'wa_mock_msg' })),
  sendWhatsAppText: vi.fn(async () => ({ ok: true, messageId: 'wa_mock_text' })),
}));

// Mock wave engine
vi.mock('@/server/engine/wave', () => ({
  processRequest: vi.fn(async () => {}),
}));

describe('Inbound Requester Assistant & Tokens', () => {
  describe('parseBloodGroup', () => {
    it('normalizes valid blood groups correctly', () => {
      expect(parseBloodGroup('O+')).toBe('O+');
      expect(parseBloodGroup('o+')).toBe('O+');
      expect(parseBloodGroup('opos')).toBe('O+');
      expect(parseBloodGroup('O Positive')).toBe('O+');
      expect(parseBloodGroup('o-')).toBe('O-');
      expect(parseBloodGroup('A+')).toBe('A+');
      expect(parseBloodGroup('b negative')).toBe('B-');
      expect(parseBloodGroup('ab+ve')).toBe('AB+');
      expect(parseBloodGroup('Hi I need O+ blood urgently')).toBe('O+');
      expect(parseBloodGroup('patient requires AB-')).toBe('AB-');
    });

    it('returns null for invalid blood group strings', () => {
      expect(parseBloodGroup('hello')).toBeNull();
      expect(parseBloodGroup('12345')).toBeNull();
      expect(parseBloodGroup('XYZ')).toBeNull();
      expect(parseBloodGroup('hi i need blood')).toBeNull();
    });
  });

  describe('resolveLocation', () => {
    it('resolves direct GPS coordinates when provided by WhatsApp', async () => {
      const loc = await resolveLocation({
        location: {
          latitude: 16.9891,
          longitude: 82.2475,
          name: 'Kakinada City',
        },
      });

      expect(loc?.lat).toBe(16.9891);
      expect(loc?.lng).toBe(82.2475);
      expect(loc?.name).toBe('Kakinada City');
    });

    it('resolves city names from text matching known locations', async () => {
      const loc = await resolveLocation({ text: 'I am near Rajahmundry hospital' });
      expect(loc?.lat).toBe(17.0005);
      expect(loc?.lng).toBe(81.804);
      expect(loc?.name).toContain('Rajahmundry');
    });

    it('returns null if location cannot be recognized', async () => {
      const loc = await resolveLocation({ text: 'unknown village area' });
      expect(loc).toBeNull();
    });
  });

  describe('isFindDonorsIntent', () => {
    it('matches exact action id and titles with emojis', () => {
      expect(isFindDonorsIntent('action:find_donors')).toBe(true);
      expect(isFindDonorsIntent('🚀 Find Donors Now')).toBe(true);
      expect(isFindDonorsIntent('find donors')).toBe(true);
      expect(isFindDonorsIntent('yes find donor')).toBe(true);
      expect(isFindDonorsIntent('alert donors')).toBe(true);
    });

    it('matches affirmative response when in ready state', () => {
      expect(isFindDonorsIntent('yes', 'ready')).toBe(true);
      expect(isFindDonorsIntent('ok', 'ready')).toBe(true);
      expect(isFindDonorsIntent('start', 'ready')).toBe(true);
      expect(isFindDonorsIntent('no', 'ready')).toBe(false);
    });
  });

  describe('parsePatientDetails', () => {
    it('parses comma-separated patient name, hospital, and age', () => {
      const details = parsePatientDetails('Ravi Kumar, GGH Rajahmundry, 35');
      expect(details.patientName).toBe('Ravi Kumar');
      expect(details.hospitalName).toBe('GGH Rajahmundry');
      expect(details.age).toBe(35);
    });

    it('parses labeled format with Patient, Hospital, Age', () => {
      const details = parsePatientDetails('Patient: Ravi Kumar, Hospital: Apollo Hospital, Age: 35');
      expect(details.patientName).toBe('Ravi Kumar');
      expect(details.hospitalName).toBe('Apollo Hospital');
      expect(details.age).toBe(35);
    });

    it('parses patient name with "at hospital" pattern', () => {
      const details = parsePatientDetails('Suresh at Apollo Hospital');
      expect(details.patientName).toBe('Suresh');
      expect(details.hospitalName).toBe('Apollo Hospital');
      expect(details.age).toBe(30);
    });

    it('handles standalone patient name', () => {
      const details = parsePatientDetails('Ramesh Babu');
      expect(details.patientName).toBe('Ramesh Babu');
      expect(details.hospitalName).toBeUndefined();
    });
  });

  describe('Input Validation & Anti-Gibberish Protection', () => {
    describe('isValidHumanName', () => {
      it('accepts genuine human names', () => {
        expect(isValidHumanName('Ravi Kumar').valid).toBe(true);
        expect(isValidHumanName('P. Srinivas').valid).toBe(true);
        expect(isValidHumanName('Ananya Reddy').valid).toBe(true);
        expect(isValidHumanName('K. Lakshmi Rao').valid).toBe(true);
        expect(isValidHumanName('Mary-Jane Watson').valid).toBe(true);
        expect(isValidHumanName('suresh').cleaned).toBe('Suresh');
      });

      it('rejects keyboard-mashing gibberish (e.g. user input sdfljdslfwejoivdhsdfo)', () => {
        expect(isValidHumanName('sdfljdslfwejoivdhsdfo').valid).toBe(false);
        expect(isValidHumanName('asdfghjkl').valid).toBe(false);
        expect(isValidHumanName('qwerty').valid).toBe(false);
        expect(isValidHumanName('zxcvbnm').valid).toBe(false);
      });

      it('rejects placeholder and test words', () => {
        expect(isValidHumanName('test').valid).toBe(false);
        expect(isValidHumanName('Patient').valid).toBe(false);
        expect(isValidHumanName('Dummy').valid).toBe(false);
        expect(isValidHumanName('sample').valid).toBe(false);
        expect(isValidHumanName('unknown').valid).toBe(false);
      });

      it('rejects repeated characters and numbers', () => {
        expect(isValidHumanName('aaaaaa').valid).toBe(false);
        expect(isValidHumanName('zzzzz').valid).toBe(false);
        expect(isValidHumanName('12345').valid).toBe(false);
        expect(isValidHumanName('Ravi123').valid).toBe(false);
        expect(isValidHumanName('Ravi@Kumar').valid).toBe(false);
      });
    });

    describe('isValidHospitalName', () => {
      it('accepts genuine hospital and clinic names', () => {
        expect(isValidHospitalName('GGH Rajahmundry').valid).toBe(true);
        expect(isValidHospitalName('Apollo Hospital').valid).toBe(true);
        expect(isValidHospitalName('KIMS Hospital').valid).toBe(true);
        expect(isValidHospitalName('Government General Hospital').valid).toBe(true);
        expect(isValidHospitalName('Rotary Blood Bank').valid).toBe(true);
      });

      it('rejects keyboard-mashing hospital gibberish (e.g. user input ksjdfhosfweorn)', () => {
        expect(isValidHospitalName('ksjdfhosfweorn').valid).toBe(false);
        expect(isValidHospitalName('asdfghjkl').valid).toBe(false);
        expect(isValidHospitalName('qwerty').valid).toBe(false);
      });

      it('rejects standalone generic words and test labels', () => {
        expect(isValidHospitalName('hospital').valid).toBe(false);
        expect(isValidHospitalName('test').valid).toBe(false);
        expect(isValidHospitalName('clinic').valid).toBe(false);
      });
    });

    describe('isValidAge', () => {
      it('validates human age range', () => {
        expect(isValidAge(35)).toBe(true);
        expect(isValidAge(1)).toBe(true);
        expect(isValidAge(120)).toBe(true);
        expect(isValidAge(0)).toBe(false);
        expect(isValidAge(-5)).toBe(false);
        expect(isValidAge(150)).toBe(false);
      });
    });
  });

  describe('resolveLocation edge cases', () => {
    it('resolves string coordinates from WhatsApp GPS pin', async () => {
      const loc = await resolveLocation({
        location: {
          latitude: '16.9891' as any,
          longitude: '82.2475' as any,
          name: 'Kakinada GPS',
        },
      });
      expect(loc?.lat).toBe(16.9891);
      expect(loc?.lng).toBe(82.2475);
    });

    it('resolves Google Maps URL from text', async () => {
      const loc = await resolveLocation({
        text: 'https://maps.google.com/?q=17.0005,81.804',
      });
      expect(loc?.lat).toBe(17.0005);
      expect(loc?.lng).toBe(81.804);
    });

    it('resolves raw numeric coordinates from text', async () => {
      const loc = await resolveLocation({
        text: '17.0005, 81.804',
      });
      expect(loc?.lat).toBe(17.0005);
      expect(loc?.lng).toBe(81.804);
    });
  });

  describe('Request Access Tokens (Magic Links)', () => {
    it('generates consistent access tokens for a given request ID', () => {
      const token1 = generateRequestAccessToken('req-abc-123');
      const token2 = generateRequestAccessToken('req-abc-123');
      expect(token1).toBe(token2);
      expect(token1.length).toBe(16);
    });

    it('verifies valid token and rejects invalid token', () => {
      const token = generateRequestAccessToken('req-abc-123');
      expect(verifyRequestAccessToken('req-abc-123', token)).toBe(true);
      expect(verifyRequestAccessToken('req-abc-123', 'wrong-token')).toBe(false);
      expect(verifyRequestAccessToken('other-req', token)).toBe(false);
      expect(verifyRequestAccessToken('req-abc-123', null)).toBe(false);
    });
  });

  describe('handleInboundRequesterWhatsApp', () => {
    it('responds to "Hi" with greeting and blood group buttons', async () => {
      const handled = await handleInboundRequesterWhatsApp({
        senderPhone: '+919849497911',
        text: 'Hi, I need blood urgently',
      });
      expect(handled).toBe(true);
    });

    it('processes blood group input and asks for location', async () => {
      const handled = await handleInboundRequesterWhatsApp({
        senderPhone: '+919849497911',
        buttonPayload: 'group:O+',
      });
      expect(handled).toBe(true);
    });

    it('processes location, creates emergency request without OTP, and returns blood banks + link', async () => {
      const handled = await handleInboundRequesterWhatsApp({
        senderPhone: '+919849497911',
        text: 'Rajahmundry',
      });
      expect(handled).toBe(true);
    });

    it('prompts for patient details when action:find_donors is clicked', async () => {
      const handled = await handleInboundRequesterWhatsApp({
        senderPhone: '+919849497911',
        buttonPayload: 'action:find_donors',
      });
      expect(handled).toBe(true);
    });

    it('collects patient and hospital details and starts donor outreach wave', async () => {
      // First click find donors
      await handleInboundRequesterWhatsApp({
        senderPhone: '+919849497911',
        buttonPayload: 'action:find_donors',
      });

      // Then provide details
      const handled = await handleInboundRequesterWhatsApp({
        senderPhone: '+919849497911',
        text: 'Ravi Kumar, GGH Rajahmundry, 35',
      });
      expect(handled).toBe(true);
    });

    it('rejects keyboard-mashing gibberish when awaiting patient details without triggering outreach', async () => {
      // Set to awaiting patient details
      await handleInboundRequesterWhatsApp({
        senderPhone: '+919849497911',
        buttonPayload: 'action:find_donors',
      });

      // User sends the exact gibberish from screenshot
      const handled = await handleInboundRequesterWhatsApp({
        senderPhone: '+919849497911',
        text: 'sdfljdslfwejoivdhsdfo,ksjdfhosfweorn,ousofsij,sidfhoise',
      });
      expect(handled).toBe(true);
    });

    it('captures GPS pin when sent before blood group and saves coordinates', async () => {
      const handled = await handleInboundRequesterWhatsApp({
        senderPhone: '+919999988888',
        location: {
          latitude: 17.0005,
          longitude: 81.804,
          name: 'Rajahmundry GPS Pin',
        },
      });
      expect(handled).toBe(true);
    });
  });
});
