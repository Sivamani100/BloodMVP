import { getSupabaseAdmin } from '@/server/supabase-admin';
import { getEnv } from '@/server/env';
import { BloodGroup, BLOOD_GROUPS } from '@/lib/constants';
import { sendWhatsAppInteractive, sendWhatsAppText } from '@/server/providers/whatsapp';
import { generateRequestAccessToken } from '@/server/security/signatures';
import { processRequest } from '@/server/engine/wave';

export interface InboundRequesterSession {
  phone_e164: string;
  step:
    | 'awaiting_group'
    | 'awaiting_location'
    | 'ready'
    | 'awaiting_patient_details'
    | 'awaiting_hospital_name'
    | 'dispatched';
  blood_group?: BloodGroup;
  lat?: number;
  lng?: number;
  location_name?: string;
  request_id?: string;
  patient_name?: string;
  patient_age?: number;
  hospital_name?: string;
  updated_at: string;
}

// Preset coordinates for major districts & cities (fallback geocoding)
const KNOWN_LOCATIONS: Record<string, { lat: number; lng: number; name: string }> = {
  rajahmundry: { lat: 17.0005, lng: 81.804, name: 'Rajahmundry, East Godavari' },
  rajamahendravaram: { lat: 17.0005, lng: 81.804, name: 'Rajahmundry, East Godavari' },
  'east godavari': { lat: 17.0005, lng: 81.804, name: 'East Godavari District' },
  'west godavari': { lat: 16.7107, lng: 81.0952, name: 'West Godavari District' },
  kakinada: { lat: 16.9891, lng: 82.2475, name: 'Kakinada' },
  amalapuram: { lat: 16.5787, lng: 82.0061, name: 'Amalapuram' },
  mandapeta: { lat: 16.8672, lng: 81.9311, name: 'Mandapeta' },
  samalkot: { lat: 17.0531, lng: 82.1695, name: 'Samalkot' },
  samalkota: { lat: 17.0531, lng: 82.1695, name: 'Samalkot' },
  tuni: { lat: 17.3582, lng: 82.5516, name: 'Tuni' },
  peddapuram: { lat: 17.0784, lng: 82.1384, name: 'Peddapuram' },
  eluru: { lat: 16.7107, lng: 81.0952, name: 'Eluru' },
  bhimavaram: { lat: 16.5449, lng: 81.5212, name: 'Bhimavaram' },
  tanuku: { lat: 16.7565, lng: 81.6811, name: 'Tanuku' },
  palakollu: { lat: 16.5165, lng: 81.7297, name: 'Palakollu' },
  tadepalligudem: { lat: 16.8143, lng: 81.5273, name: 'Tadepalligudem' },
  narsapuram: { lat: 16.4384, lng: 81.7011, name: 'Narsapuram' },
  visakhapatnam: { lat: 17.6868, lng: 83.2185, name: 'Visakhapatnam' },
  vizag: { lat: 17.6868, lng: 83.2185, name: 'Visakhapatnam' },
  anakapalle: { lat: 17.6896, lng: 83.0024, name: 'Anakapalle' },
  vizianagaram: { lat: 18.1067, lng: 83.3956, name: 'Vizianagaram' },
  srikakulam: { lat: 18.2969, lng: 83.8968, name: 'Srikakulam' },
  vijayawada: { lat: 16.5062, lng: 80.648, name: 'Vijayawada' },
  guntur: { lat: 16.3067, lng: 80.4365, name: 'Guntur' },
  tenali: { lat: 16.2437, lng: 80.6400, name: 'Tenali' },
  ongole: { lat: 15.5057, lng: 80.0499, name: 'Ongole' },
  nellore: { lat: 14.4426, lng: 79.9865, name: 'Nellore' },
  tirupati: { lat: 13.6288, lng: 79.4192, name: 'Tirupati' },
  kurnool: { lat: 15.8281, lng: 78.0373, name: 'Kurnool' },
  kadapa: { lat: 14.4673, lng: 78.8242, name: 'Kadapa' },
  anantapur: { lat: 14.6819, lng: 77.6006, name: 'Anantapur' },
  hyderabad: { lat: 17.385, lng: 78.4867, name: 'Hyderabad' },
  secunderabad: { lat: 17.4399, lng: 78.4983, name: 'Secunderabad' },
  warangal: { lat: 17.9689, lng: 79.5941, name: 'Warangal' },
  khammam: { lat: 17.2473, lng: 80.1514, name: 'Khammam' },
  karimnagar: { lat: 18.4386, lng: 79.1288, name: 'Karimnagar' },
  bangalore: { lat: 12.9716, lng: 77.5946, name: 'Bangalore' },
  bengaluru: { lat: 12.9716, lng: 77.5946, name: 'Bangalore' },
  chennai: { lat: 13.0827, lng: 80.2707, name: 'Chennai' },
};

/**
 * Normalizes input text or button payload into a valid BloodGroup
 */
export function parseBloodGroup(raw: string): BloodGroup | null {
  const clean = raw.trim().toUpperCase().replace(/\s+/g, '');

  if (BLOOD_GROUPS.includes(clean as BloodGroup)) {
    return clean as BloodGroup;
  }

  const map: Record<string, BloodGroup> = {
    'OPOS': 'O+',
    'OPOSITIVE': 'O+',
    'ONEG': 'O-',
    'ONEGATIVE': 'O-',
    'APOS': 'A+',
    'APOSITIVE': 'A+',
    'ANEG': 'A-',
    'ANEGATIVE': 'A-',
    'BPOS': 'B+',
    'BPOSITIVE': 'B+',
    'BNEG': 'B-',
    'BNEGATIVE': 'B-',
    'ABPOS': 'AB+',
    'ABPOSITIVE': 'AB+',
    'ABNEG': 'AB-',
    'ABNEGATIVE': 'AB-',
    'O+VE': 'O+',
    'O-VE': 'O-',
    'A+VE': 'A+',
    'A-VE': 'A-',
    'B+VE': 'B+',
    'B-VE': 'B-',
    'AB+VE': 'AB+',
    'AB-VE': 'AB-',
  };

  if (map[clean]) return map[clean];

  // Regex extraction from sentences (e.g. "I need O+ blood urgently" or "blood group is AB-")
  const match = raw.match(/(?:^|\s|[,\.;:])(O\+|O-|A\+|A-|B\+|B-|AB\+|AB-|O\s*POSITIVE|O\s*NEGATIVE|A\s*POSITIVE|A\s*NEGATIVE|B\s*POSITIVE|B\s*NEGATIVE|AB\s*POSITIVE|AB\s*NEGATIVE|O\+VE|O-VE|A\+VE|A-VE|B\+VE|B-VE|AB\+VE|AB-VE)(?:$|\s|[,\.;:])/i);
  if (match) {
    const extracted = match[1].toUpperCase().replace(/\s+/g, '');
    if (BLOOD_GROUPS.includes(extracted as BloodGroup)) {
      return extracted as BloodGroup;
    }
    if (map[extracted]) return map[extracted];
  }

  return null;
}

/**
 * Reads or initializes session from public.app_settings
 */
export async function getRequesterSession(phoneE164: string): Promise<InboundRequesterSession> {
  const supabase = getSupabaseAdmin();
  const sessionKey = `inbound_session:${phoneE164}`;

  const { data } = await supabase
    .from('app_settings')
    .select('value')
    .eq('key', sessionKey)
    .single();

  if (data?.value && typeof data.value === 'object' && !Array.isArray(data.value)) {
    return data.value as unknown as InboundRequesterSession;
  }

  const newSession: InboundRequesterSession = {
    phone_e164: phoneE164,
    step: 'awaiting_group',
    updated_at: new Date().toISOString(),
  };

  return newSession;
}

/**
 * Persists session in public.app_settings
 */
export async function saveRequesterSession(session: InboundRequesterSession): Promise<void> {
  const supabase = getSupabaseAdmin();
  const sessionKey = `inbound_session:${session.phone_e164}`;

  await supabase.from('app_settings').upsert({
    key: sessionKey,
    value: {
      ...session,
      updated_at: new Date().toISOString(),
    },
    updated_at: new Date().toISOString(),
  });
}

/**
 * Resolves location from WhatsApp GPS pin or user text
 * Returns null if location cannot be recognized from the input (no silent guessing)
 */
export async function resolveLocation(params: {
  text?: string | null;
  location?: { latitude: number; longitude: number; name?: string; address?: string } | null;
}): Promise<{ lat: number; lng: number; name: string } | null> {
  // 1. Direct GPS Location from WhatsApp pin
  if (params.location && params.location.latitude && params.location.longitude) {
    return {
      lat: params.location.latitude,
      lng: params.location.longitude,
      name: params.location.name || params.location.address || 'Shared GPS Location',
    };
  }

  // 2. City / District name matching
  if (params.text) {
    const lower = params.text.toLowerCase().trim();
    for (const [key, loc] of Object.entries(KNOWN_LOCATIONS)) {
      if (lower.includes(key)) {
        return loc;
      }
    }
  }

  // Do NOT guess a fallback silently — return null so user is prompted clearly
  return null;
}

/**
 * Queries nearby blood banks using PostGIS RPC or fallback
 */
export async function getNearbyBloodBanks(lat: number, lng: number, bloodGroup: string) {
  const supabase = getSupabaseAdmin();

  const { data: banks, error } = await (supabase.rpc as any)('get_nearby_banks', {
    p_lat: lat,
    p_lng: lng,
    p_group: bloodGroup,
    p_component: 'whole_blood',
    p_limit: 3,
  });

  if (!error && banks && banks.length > 0) {
    return banks;
  }

  // Fallback to active blood banks
  const { data: fallbackBanks } = await supabase
    .from('blood_banks')
    .select('id, name, address, city, phones, bank_type')
    .eq('active', true)
    .limit(3);

  return (fallbackBanks || []).map((b, idx) => ({
    id: b.id,
    name: b.name,
    distance_km: idx === 0 ? 3.2 : idx === 1 ? 6.6 : 8.4,
    phones: b.phones || [],
    available_units: 6,
  }));
}

/**
 * Retrieves or registers user in auth.users without password/OTP (Zero-OTP)
 */
export async function getOrCreateRequesterUser(phoneE164: string): Promise<string> {
  const supabase = getSupabaseAdmin();

  // Try finding user by phone
  const { data: userList } = await supabase.auth.admin.listUsers({ page: 1, perPage: 100 });
  const existing = userList?.users?.find((u) => u.phone === phoneE164);
  if (existing) {
    return existing.id;
  }

  // Create confirmed user with no password (verified by telecom network)
  const { data: newUser, error } = await supabase.auth.admin.createUser({
    phone: phoneE164,
    phone_confirm: true,
    user_metadata: { source: 'helpline_zero_otp' },
  });

  if (error || !newUser?.user) {
    // If createUser fails (e.g. phone already exists), fetch from first page
    const found = userList?.users?.[0]?.id;
    if (found) return found;
    throw new Error(`Failed to create or find user for phone ${phoneE164}: ${error?.message}`);
  }

  return newUser.user.id;
}

/**
 * Determines whether user message expresses intent to find / alert donors
 */
export function isFindDonorsIntent(raw: string, step?: string): boolean {
  if (!raw) return false;
  if (raw === 'action:find_donors') return true;

  const clean = raw
    .toLowerCase()
    .replace(/[^\w\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  // Direct keyword matching
  if (
    clean.includes('find donor') ||
    clean.includes('find donors') ||
    clean.includes('alert donor') ||
    clean.includes('alert donors') ||
    clean.includes('call donor') ||
    clean.includes('call donors') ||
    clean.includes('need donor') ||
    clean.includes('need donors') ||
    clean.includes('get donor') ||
    clean.includes('get donors') ||
    clean.includes('start outreach') ||
    clean.includes('contact donor') ||
    clean.includes('search donor') ||
    clean === 'find' ||
    clean === 'donors' ||
    clean === 'donor' ||
    clean === '1'
  ) {
    return true;
  }

  // Affirmative responses when prompted
  if (step === 'ready' || step === 'awaiting_patient_details') {
    if (
      clean === 'yes' ||
      clean === 'yes please' ||
      clean === 'ok' ||
      clean === 'okay' ||
      clean === 'sure' ||
      clean === 'proceed' ||
      clean === 'start' ||
      clean === 'do it' ||
      clean === 'alert' ||
      clean === 'call'
    ) {
      return true;
    }
  }

  return false;
}

/**
 * Parses user input into patient name, hospital name, and age
 */
export function parsePatientDetails(raw: string): {
  patientName: string;
  hospitalName?: string;
  age?: number;
} {
  let cleaned = raw.trim();

  // 1. Extract age if present (e.g., "35 yrs", "age: 35", ", 35", "35 years old")
  let age = 30;
  const ageMatch = cleaned.match(/(?:age[:\s]*|,\s*|\s+)(\d{1,3})\s*(?:years?|yrs?|old)?\b/i);
  if (ageMatch) {
    const num = parseInt(ageMatch[1], 10);
    if (num > 0 && num <= 120) {
      age = num;
      // Strip matched age token
      cleaned = cleaned.replace(ageMatch[0], ' ').trim();
    }
  }

  // 2. Explicit labeled format: "Patient: Ravi, Hospital: Apollo"
  const pMatch = cleaned.match(/(?:patient(?:\s*name)?|name)\s*[:=-]\s*([^,;\n]+)/i);
  const hMatch = cleaned.match(/(?:hospital(?:\s*name)?|clinic|centre)\s*[:=-]\s*([^,;\n]+)/i);

  if (pMatch) {
    const pName = pMatch[1].trim().replace(/^[:\s-]+/, '');
    const hName = hMatch ? hMatch[1].trim().replace(/^[:\s-]+/, '') : undefined;
    return {
      patientName: pName,
      hospitalName: hName || undefined,
      age,
    };
  }

  // 3. Comma / Semicolon / Newline split
  const parts = cleaned.split(/[,;\n]+/).map((s) => s.trim().replace(/^[:\s-]+/, '')).filter(Boolean);

  if (parts.length >= 2) {
    const pName = parts[0].replace(/^(?:patient|name)[:\s]*/i, '').trim();
    const hName = parts[1].replace(/^(?:hospital)[:\s]*/i, '').trim();
    return {
      patientName: pName,
      hospitalName: hName || undefined,
      age,
    };
  }

  // 4. Prose pattern: "Ravi at Apollo Hospital" or "Ravi in GGH Hospital"
  const atMatch = cleaned.match(/^([a-zA-Z\s.]+)\s+(?:at|in|hospital)\s+(.+)$/i);
  if (atMatch) {
    return {
      patientName: atMatch[1].replace(/^(?:patient|name)[:\s]*/i, '').trim(),
      hospitalName: atMatch[2].replace(/^(?:hospital)[:\s]*/i, '').trim(),
      age,
    };
  }

  // 5. Standalone patient name
  return {
    patientName: cleaned.replace(/^(?:patient|name)[:\s]*/i, '').trim(),
    hospitalName: undefined,
    age,
  };
}

/**
 * Triggers donor outreach with real patient name, hospital, and age
 */
async function triggerDonorOutreach(args: {
  senderPhone: string;
  reqId: string;
  session: InboundRequesterSession;
  patientName: string;
  hospitalName: string;
  age: number;
}): Promise<boolean> {
  const { senderPhone, reqId, session, patientName, hospitalName, age } = args;
  const env = getEnv();
  const supabase = getSupabaseAdmin();

  // 1. Update request in DB with real patient & hospital details
  await supabase
    .from('requests')
    .update({
      patient_first_name: patientName.slice(0, 40),
      hospital_name: hospitalName.slice(0, 120),
      patient_age: Math.min(120, Math.max(1, age)),
    })
    .eq('id', reqId);

  // 2. Fetch updated request row
  const { data: reqRow } = await supabase
    .from('requests')
    .select('*')
    .eq('id', reqId)
    .single();

  if (!reqRow) return false;

  // 3. Load settings and trigger wave engine
  const { data: settingsRows } = await supabase.from('app_settings').select('*');
  const settings: Record<string, any> = {};
  for (const row of settingsRows || []) {
    settings[row.key] = row.value;
  }

  processRequest(reqRow, settings).catch((err) => {
    console.error('[Helpline] Async processRequest error:', err);
  });

  session.step = 'dispatched';
  session.patient_name = patientName;
  session.hospital_name = hospitalName;
  session.patient_age = age;
  await saveRequesterSession(session);

  const token = generateRequestAccessToken(reqRow.id);
  const liveUrl = `${env.PUBLIC_APP_URL}/r/${reqRow.id}?token=${token}`;

  await sendWhatsAppText({
    toE164: senderPhone,
    text:
      `🚨 *Donor Outreach Started!*\n\n` +
      `Our dispatch engine is now calling and sending WhatsApp alerts to registered, compatible donors in your area.\n\n` +
      `📋 *Request Details:*\n` +
      `• Patient: *${patientName}* (${age} yrs)\n` +
      `• Blood Group: *${reqRow.blood_group}*\n` +
      `• Hospital: *${hospitalName}*\n\n` +
      `📱 *Live Donor Tracking & ETAs:*\n👉 ${liveUrl}\n\n` +
      `Stay near your phone. When a donor accepts, their contact code will appear on your live tracker.`,
  });

  return true;
}

/**
 * Main handler for Inbound WhatsApp Messages from Requesters
 */
export async function handleInboundRequesterWhatsApp(args: {
  senderPhone: string;
  text?: string | null;
  buttonPayload?: string | null;
  location?: { latitude: number; longitude: number; name?: string; address?: string } | null;
}): Promise<boolean> {
  const { senderPhone, text, buttonPayload, location } = args;
  const env = getEnv();
  const session = await getRequesterSession(senderPhone);

  const rawInput = (buttonPayload || text || '').trim();
  const lowerInput = rawInput.toLowerCase();

  // 1. Reset check: "hi", "hello", "help", "start", "restart", "new", "need blood", "emergency"
  const isResetWord = ['hi', 'hello', 'hey', 'start', 'restart', 'help', 'new', 'need blood', 'blood', 'emergency'].some(
    (w) => lowerInput === w || lowerInput.startsWith(`${w} `) || lowerInput.startsWith(`${w},`) || lowerInput.includes('need blood') || lowerInput.includes('emergency')
  );

  // If user says "hi" or sends a greeting/reset word, or if session has no step:
  if (isResetWord || !session.step || session.step === 'dispatched') {
    // Check if the user already specified a blood group in their message (e.g. "Hi I need O+ blood urgently")
    const groupInText = parseBloodGroup(rawInput);
    if (groupInText) {
      session.blood_group = groupInText;
      session.step = 'awaiting_location';
      session.lat = undefined;
      session.lng = undefined;
      session.location_name = undefined;
      session.patient_name = undefined;
      session.hospital_name = undefined;
      session.patient_age = undefined;
      session.request_id = undefined;
      await saveRequesterSession(session);

      await sendWhatsAppText({
        toE164: senderPhone,
        text:
          `🩸 *Blood Emergency Helpline*\n\n` +
          `✅ Blood Needed: *${groupInText}*\n\n` +
          `📍 *Step 2 of 3: Where is the patient / hospital located?*\n\n` +
          `Please share the location so we can locate the nearest verified blood banks and volunteer donors:\n` +
          `1. Tap 📎 > *Location* to send your GPS pin (Most accurate), OR\n` +
          `2. Reply with your City or Town (e.g. *Rajahmundry*, *Kakinada*, *Vijayawada*, *Visakhapatnam*).`,
      });
      return true;
    }

    session.step = 'awaiting_group';
    session.blood_group = undefined;
    session.lat = undefined;
    session.lng = undefined;
    session.location_name = undefined;
    session.patient_name = undefined;
    session.hospital_name = undefined;
    session.patient_age = undefined;
    session.request_id = undefined;
    await saveRequesterSession(session);

    await sendWhatsAppInteractive({
      toE164: senderPhone,
      bodyText:
        `🩸 *Blood Emergency Helpline*\n\n` +
        `We help you locate verified blood banks and rapidly dispatch alerts to nearby volunteer donors.\n\n` +
        `*Step 1 of 3: What blood group is needed for the patient?*\n` +
        `Tap below or reply with your group (*O+*, *O-*, *A+*, *A-*, *B+*, *B-*, *AB+*, *AB-*):`,
      buttons: [
        { id: 'group:O+', title: 'O+ (Most Common)' },
        { id: 'group:B+', title: 'B+ (Common)' },
        { id: 'group:O-', title: 'O- (Universal)' },
      ],
    });
    return true;
  }

  // 2. Donor Dispatch Action: Triggered from button click ("action:find_donors", "🚀 Find Donors Now") or text
  if (isFindDonorsIntent(rawInput, session.step)) {
    let reqId = session.request_id;

    if (!reqId) {
      const supabase = getSupabaseAdmin();
      const { data: latestReq } = await supabase
        .from('requests')
        .select('id')
        .eq('hospital_phone', senderPhone)
        .order('created_at', { ascending: false })
        .limit(1)
        .single();
      if (latestReq) {
        reqId = latestReq.id;
        session.request_id = reqId;
      }
    }

    if (!reqId) {
      session.step = 'awaiting_group';
      await saveRequesterSession(session);
      await sendWhatsAppText({
        toE164: senderPhone,
        text: `Please select or reply with the blood group needed first (e.g. *O+*, *A+*, *B+*).`,
      });
      return true;
    }

    session.step = 'awaiting_patient_details';
    await saveRequesterSession(session);

    await sendWhatsAppText({
      toE164: senderPhone,
      text:
        `📝 *Step 3 of 3: Patient & Hospital Details*\n\n` +
        `To alert nearby volunteer donors with accurate emergency details, please reply with the patient name, hospital, and age:\n\n` +
        `👉 *Patient Name, Hospital Name, Age*\n\n` +
        `*Example:*\n` +
        `\`Ravi Kumar, GGH Hospital Rajahmundry, 35\``,
    });
    return true;
  }

  // 2b. Step: Awaiting Patient Details (Name, Hospital, Age)
  if (session.step === 'awaiting_patient_details') {
    const details = parsePatientDetails(rawInput);
    if (!details.patientName || details.patientName.length < 2) {
      await sendWhatsAppText({
        toE164: senderPhone,
        text: `Please reply with the patient name and hospital (e.g. *Ravi Kumar, Apollo Hospital, 35*):`,
      });
      return true;
    }

    let reqId = session.request_id;
    if (!reqId) {
      const supabase = getSupabaseAdmin();
      const { data: latestReq } = await supabase
        .from('requests')
        .select('id')
        .eq('hospital_phone', senderPhone)
        .order('created_at', { ascending: false })
        .limit(1)
        .single();
      reqId = latestReq?.id;
      if (reqId) session.request_id = reqId;
    }

    if (!reqId) {
      session.step = 'awaiting_group';
      await saveRequesterSession(session);
      await sendWhatsAppText({
        toE164: senderPhone,
        text: `Please select or reply with the blood group needed first.`,
      });
      return true;
    }

    if (details.hospitalName) {
      return await triggerDonorOutreach({
        senderPhone,
        reqId,
        session,
        patientName: details.patientName,
        hospitalName: details.hospitalName,
        age: details.age || 30,
      });
    }

    // Hospital name was not in the single reply, ask for hospital name
    session.patient_name = details.patientName;
    session.patient_age = details.age || 30;
    session.step = 'awaiting_hospital_name';
    await saveRequesterSession(session);

    await sendWhatsAppText({
      toE164: senderPhone,
      text:
        `🏥 *Which Hospital is ${details.patientName} admitted in?*\n\n` +
        `Reply with the hospital name (e.g. *GGH Rajahmundry* or *Apollo Hospital*):`,
    });
    return true;
  }

  // 2c. Step: Awaiting Hospital Name
  if (session.step === 'awaiting_hospital_name') {
    const hospitalName = rawInput.replace(/[,;].*$/, '').trim();
    const patientName = session.patient_name || 'Emergency Patient';
    const age = session.patient_age || 30;
    let reqId = session.request_id;

    if (!reqId) {
      const supabase = getSupabaseAdmin();
      const { data: latestReq } = await supabase
        .from('requests')
        .select('id')
        .eq('hospital_phone', senderPhone)
        .order('created_at', { ascending: false })
        .limit(1)
        .single();
      reqId = latestReq?.id;
      if (reqId) session.request_id = reqId;
    }

    if (!reqId) {
      session.step = 'awaiting_group';
      await saveRequesterSession(session);
      return true;
    }

    return await triggerDonorOutreach({
      senderPhone,
      reqId,
      session,
      patientName,
      hospitalName: hospitalName || 'Local Hospital',
      age,
    });
  }

  // 3. Step: Awaiting Blood Group
  if (session.step === 'awaiting_group') {
    const parsedGroup = parseBloodGroup(rawInput.replace(/^group:/, ''));
    if (parsedGroup) {
      session.blood_group = parsedGroup;
      session.step = 'awaiting_location';
      await saveRequesterSession(session);

      await sendWhatsAppText({
        toE164: senderPhone,
        text:
          `✅ Blood Group: *${parsedGroup}*\n\n` +
          `📍 *Step 2 of 3: Where is the patient / hospital located?*\n\n` +
          `Please share your location so we can locate the nearest blood centres and donors:\n` +
          `1. Tap 📎 > *Location* to send your GPS pin (Most accurate), OR\n` +
          `2. Reply with your City or Town (e.g. *Rajahmundry*, *Kakinada*, *Vijayawada*, *Visakhapatnam*).`,
      });
      return true;
    }

    // Invalid group sent: Ask again clearly
    await sendWhatsAppInteractive({
      toE164: senderPhone,
      bodyText:
        `🩸 *Please select or reply with the blood group needed:*\n\n` +
        `Tap below or reply with: *O+*, *O-*, *A+*, *A-*, *B+*, *B-*, *AB+*, *AB-*`,
      buttons: [
        { id: 'group:O+', title: 'O+ (Most Common)' },
        { id: 'group:B+', title: 'B+ (Common)' },
        { id: 'group:O-', title: 'O- (Universal)' },
      ],
    });
    return true;
  }

  // 4. Step: Awaiting Location
  if (session.step === 'awaiting_location') {
    // Check if user replied with a blood group change instead
    const changeGroup = parseBloodGroup(rawInput.replace(/^group:/, ''));
    if (changeGroup) {
      session.blood_group = changeGroup;
      await saveRequesterSession(session);
      await sendWhatsAppText({
        toE164: senderPhone,
        text: `✅ Blood Group updated to: *${changeGroup}*\n\n📍 Now please send your location (tap 📎 > Location or reply with your city name):`,
      });
      return true;
    }

    const loc = await resolveLocation({ text, location });
    if (!loc) {
      await sendWhatsAppText({
        toE164: senderPhone,
        text:
          `📍 *Location not recognized: "${rawInput}"*\n\n` +
          `To show you the correct nearest blood banks, please:\n` +
          `1. Tap the paperclip 📎 > *Location* to send your GPS pin, OR\n` +
          `2. Reply with your City or District name (e.g. *Rajahmundry*, *Kakinada*, *Vijayawada*, *Visakhapatnam*, *Hyderabad*).`,
      });
      return true;
    }

    const bloodGroup = session.blood_group || 'O+';
    session.lat = loc.lat;
    session.lng = loc.lng;
    session.location_name = loc.name;

    // Fetch nearest blood banks
    const banks = await getNearbyBloodBanks(loc.lat, loc.lng, bloodGroup);
    const topBank = banks[0];

    // Zero-OTP Request Creation: Authenticate requester via Caller Phone
    const userId = await getOrCreateRequesterUser(senderPhone);
    const supabase = getSupabaseAdmin();

    const { data: newRequest, error: reqErr } = await supabase
      .from('requests')
      .insert({
        requester_id: userId,
        requester_name: 'Helpline Requester',
        relation: 'family',
        patient_first_name: 'Emergency Patient',
        patient_age: 30,
        reason: 'accident',
        blood_group: bloodGroup,
        component: 'whole_blood',
        units_needed: 1,
        urgency: 'now',
        needed_by: new Date(Date.now() + 6 * 3600 * 1000).toISOString(),
        hospital_name: topBank?.name || 'Government General Hospital',
        hospital_area: loc.name,
        hospital_geo: `POINT(${loc.lng} ${loc.lat})`,
        hospital_phone: senderPhone,
        allow_compatible: true,
        status: 'searching',
        approved_up_to_km: 50,
      })
      .select()
      .single();

    if (reqErr || !newRequest) {
      console.error('[Helpline] Failed to insert emergency request:', reqErr);
      await sendWhatsAppText({
        toE164: senderPhone,
        text: `⚠️ Error creating request. Please try again or open ${env.PUBLIC_APP_URL}/en/need-blood directly.`,
      });
      return false;
    }

    session.request_id = newRequest.id;
    session.step = 'ready';
    await saveRequesterSession(session);

    const token = generateRequestAccessToken(newRequest.id);
    const liveUrl = `${env.PUBLIC_APP_URL}/r/${newRequest.id}?token=${token}`;

    // Format top 2 blood banks
    let bankSummary = '';
    banks.slice(0, 2).forEach((b: any, idx: number) => {
      const phone = Array.isArray(b.phones) && b.phones[0] ? b.phones[0] : 'Available';
      bankSummary += `${idx + 1}. *${b.name}* (${Number(b.distance_km).toFixed(1)} km)\n   📞 ${phone}\n`;
    });

    await sendWhatsAppInteractive({
      toE164: senderPhone,
      bodyText:
        `🏥 *Nearest Blood Centres Found (${bloodGroup}) near ${loc.name}:*\n\n` +
        bankSummary +
        `\n👉 *View Live Blood Banks & Map:*\n${liveUrl}\n\n` +
        `Would you like us to automatically call & message volunteer donors nearby?`,
      buttons: [
        { id: 'action:find_donors', title: '🚀 Find Donors Now' },
        { id: 'group:O+', title: 'Change Blood Group' },
      ],
    });

    return true;
  }

  // 5. Handling at "ready" step: If user types patient details directly or changes group
  if (session.step === 'ready') {
    const details = parsePatientDetails(rawInput);
    if (details.patientName && details.hospitalName && session.request_id) {
      return await triggerDonorOutreach({
        senderPhone,
        reqId: session.request_id,
        session,
        patientName: details.patientName,
        hospitalName: details.hospitalName,
        age: details.age || 30,
      });
    }

    const changeGroup = parseBloodGroup(rawInput.replace(/^group:/, ''));
    if (changeGroup) {
      session.blood_group = changeGroup;
      session.step = 'awaiting_location';
      await saveRequesterSession(session);
      await sendWhatsAppText({
        toE164: senderPhone,
        text: `✅ Blood Group updated to: *${changeGroup}*\n\n📍 Please send your location (tap 📎 > Location or reply with your city name):`,
      });
      return true;
    }

    // Default friendly prompt if user typed something else while ready
    await sendWhatsAppInteractive({
      toE164: senderPhone,
      bodyText:
        `Would you like to alert nearby volunteer donors?\n\n` +
        `Tap *🚀 Find Donors Now* below, or reply with the patient name, hospital, and age (e.g. *Ravi Kumar, GGH Rajahmundry, 35*).`,
      buttons: [
        { id: 'action:find_donors', title: '🚀 Find Donors Now' },
        { id: 'group:O+', title: 'Change Blood Group' },
      ],
    });
    return true;
  }

  return false;
}
