export interface IndianStateInfo {
  code: string;
  name: string;
  isUtWithoutLegislature: boolean;
  aliases: string[];
}

export const INDIAN_STATES: IndianStateInfo[] = [
  { code: '01', name: 'Jammu and Kashmir', isUtWithoutLegislature: false, aliases: ['jammu kashmir', 'j k', 'jk'] },
  { code: '02', name: 'Himachal Pradesh', isUtWithoutLegislature: false, aliases: ['hp'] },
  { code: '03', name: 'Punjab', isUtWithoutLegislature: false, aliases: ['pb'] },
  { code: '04', name: 'Chandigarh', isUtWithoutLegislature: true, aliases: ['ch'] },
  { code: '05', name: 'Uttarakhand', isUtWithoutLegislature: false, aliases: ['uttaranchal', 'uk'] },
  { code: '06', name: 'Haryana', isUtWithoutLegislature: false, aliases: ['hr'] },
  { code: '07', name: 'Delhi', isUtWithoutLegislature: false, aliases: ['new delhi', 'nct of delhi', 'dl'] },
  { code: '08', name: 'Rajasthan', isUtWithoutLegislature: false, aliases: ['rj'] },
  { code: '09', name: 'Uttar Pradesh', isUtWithoutLegislature: false, aliases: ['up'] },
  { code: '10', name: 'Bihar', isUtWithoutLegislature: false, aliases: ['br'] },
  { code: '11', name: 'Sikkim', isUtWithoutLegislature: false, aliases: ['sk'] },
  { code: '12', name: 'Arunachal Pradesh', isUtWithoutLegislature: false, aliases: ['ar'] },
  { code: '13', name: 'Nagaland', isUtWithoutLegislature: false, aliases: ['nl'] },
  { code: '14', name: 'Manipur', isUtWithoutLegislature: false, aliases: ['mn'] },
  { code: '15', name: 'Mizoram', isUtWithoutLegislature: false, aliases: ['mz'] },
  { code: '16', name: 'Tripura', isUtWithoutLegislature: false, aliases: ['tr'] },
  { code: '17', name: 'Meghalaya', isUtWithoutLegislature: false, aliases: ['ml'] },
  { code: '18', name: 'Assam', isUtWithoutLegislature: false, aliases: ['as'] },
  { code: '19', name: 'West Bengal', isUtWithoutLegislature: false, aliases: ['wb'] },
  { code: '20', name: 'Jharkhand', isUtWithoutLegislature: false, aliases: ['jh'] },
  { code: '21', name: 'Odisha', isUtWithoutLegislature: false, aliases: ['orissa', 'od', 'or'] },
  { code: '22', name: 'Chhattisgarh', isUtWithoutLegislature: false, aliases: ['chattisgarh', 'cg'] },
  { code: '23', name: 'Madhya Pradesh', isUtWithoutLegislature: false, aliases: ['mp'] },
  { code: '24', name: 'Gujarat', isUtWithoutLegislature: false, aliases: ['gj'] },
  { code: '26', name: 'Dadra and Nagar Haveli and Daman and Diu', isUtWithoutLegislature: true, aliases: ['daman and diu', 'dadra and nagar haveli', 'dd', 'dn'] },
  { code: '27', name: 'Maharashtra', isUtWithoutLegislature: false, aliases: ['mh'] },
  { code: '29', name: 'Karnataka', isUtWithoutLegislature: false, aliases: ['ka'] },
  { code: '30', name: 'Goa', isUtWithoutLegislature: false, aliases: ['ga'] },
  { code: '31', name: 'Lakshadweep', isUtWithoutLegislature: true, aliases: ['ld'] },
  { code: '32', name: 'Kerala', isUtWithoutLegislature: false, aliases: ['kl'] },
  { code: '33', name: 'Tamil Nadu', isUtWithoutLegislature: false, aliases: ['tn'] },
  { code: '34', name: 'Puducherry', isUtWithoutLegislature: false, aliases: ['pondicherry', 'py'] },
  { code: '35', name: 'Andaman and Nicobar Islands', isUtWithoutLegislature: true, aliases: ['andaman and nicobar', 'an'] },
  { code: '36', name: 'Telangana', isUtWithoutLegislature: false, aliases: ['ts', 'tg'] },
  { code: '37', name: 'Andhra Pradesh', isUtWithoutLegislature: false, aliases: ['ap'] },
  { code: '38', name: 'Ladakh', isUtWithoutLegislature: true, aliases: ['la'] },
];

export const GSTIN_REGEX = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/;
export const PAN_REGEX = /^[A-Z]{5}[0-9]{4}[A-Z]{1}$/;
export const HSN_REGEX = /^[0-9]{4}([0-9]{2}){0,2}$/;
export const RULE_46B_NUMBER_REGEX = /^[A-Z0-9/-]{1,16}$/;
export const ALLOWED_GST_RATES = [0, 0.25, 3, 5, 12, 18, 28] as const;

function normalizeStateKey(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function resolveIndianState(input?: string | null): IndianStateInfo | null {
  if (!input || !input.trim()) return null;
  const trimmed = input.trim();

  if (/^[0-9]{2}$/.test(trimmed)) {
    return INDIAN_STATES.find((s) => s.code === trimmed) || null;
  }

  const normalized = normalizeStateKey(trimmed);
  for (const state of INDIAN_STATES) {
    if (normalizeStateKey(state.name) === normalized) return state;
    if (state.aliases.includes(normalized)) return state;
  }

  // Fallback partial match for location strings like "Kharar, Punjab"
  for (const state of INDIAN_STATES) {
    const stateNorm = normalizeStateKey(state.name);
    if (normalized.includes(stateNorm)) return state;
  }

  return null;
}

export function isValidGstin(gstin?: string | null): boolean {
  if (!gstin) return false;
  const upper = gstin.trim().toUpperCase();
  if (!GSTIN_REGEX.test(upper)) return false;
  const code = upper.slice(0, 2);
  return INDIAN_STATES.some((s) => s.code === code);
}

export function extractStateCodeFromGstin(gstin?: string | null): string | null {
  if (!gstin) return null;
  const upper = gstin.trim().toUpperCase();
  if (!isValidGstin(upper)) return null;
  return upper.slice(0, 2);
}

export function isValidPan(pan?: string | null): boolean {
  if (!pan) return false;
  return PAN_REGEX.test(pan.trim().toUpperCase());
}

export function isValidHsnCode(hsn?: string | null): boolean {
  if (!hsn) return false;
  return HSN_REGEX.test(hsn.trim());
}

export function isValidGstRate(rate: number): boolean {
  return ALLOWED_GST_RATES.some((allowed) => Math.abs(allowed - rate) < 0.0001);
}

/**
 * Returns Indian Financial Year 4-digit code (Apr 1 - Mar 31).
 * Examples:
 * - 2026-03-31 -> '2526' (FY 2025-26)
 * - 2026-04-01 -> '2627' (FY 2026-27)
 */
export function getIndianFinancialYear(dateInput: Date | string = new Date()): string {
  const date = typeof dateInput === 'string' ? new Date(dateInput) : dateInput;
  // Convert to IST (+05:30) so boundary midnight in India maps accurately
  const istMs = date.getTime() + 330 * 60 * 1000;
  const istDate = new Date(istMs);
  const year = istDate.getUTCFullYear();
  const month = istDate.getUTCMonth(); // 0 = Jan, 3 = Apr
  const startYear = month >= 3 ? year : year - 1;
  const endYear = startYear + 1;
  return `${String(startYear).slice(-2)}${String(endYear).slice(-2)}`;
}

/**
 * Formats 4-digit FY code ('2627') into human-readable '2026-27'.
 */
export function formatFinancialYearDisplay(fy?: string | null): string {
  const trimmed = (fy || '').trim();
  if (/^[0-9]{4}$/.test(trimmed)) {
    return `20${trimmed.slice(0, 2)}-${trimmed.slice(2, 4)}`;
  }
  return trimmed || '-';
}

/**
 * Normalizes '2026-27' or '2627' back to 4-digit DB FY code '2627'.
 */
export function normalizeFinancialYearCode(fy?: string | null): string | undefined {
  const trimmed = (fy || '').trim();
  if (!trimmed) return undefined;
  if (/^[0-9]{4}$/.test(trimmed)) return trimmed;
  const match = trimmed.match(/^(?:20)?([0-9]{2})-([0-9]{2})$/);
  if (match) return `${match[1]}${match[2]}`;
  return trimmed;
}

export function isValidRule46bNumber(docNumber: string): boolean {
  return docNumber.length <= 16 && RULE_46B_NUMBER_REGEX.test(docNumber);
}
