
import { STATE_TO_GST_CODE } from '../constants';

// --- REGEX CONSTANTS ---
const GSTIN_REGEX = /^\d{2}[A-Z]{5}\d{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/;
const GSTIN_CHARSET = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
const VALID_GST_STATE_CODES = new Set<string>([
  ...Object.values(STATE_TO_GST_CODE),
  '97', // Other Territory
  '99', // Centre Jurisdiction
]);
const GST_CODE_TO_STATE: Record<string, string> = Object.fromEntries(
  Object.entries(STATE_TO_GST_CODE).map(([state, code]) => [code, state])
);
const PAN_REGEX = /^[A-Z]{5}[0-9]{4}[A-Z]{1}$/;
const IFSC_REGEX = /^[A-Z]{4}0[A-Z0-9]{6}$/;
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// --- API FETCH FUNCTION ---
interface PincodeData {
  Message: string;
  Status: string;
  PostOffice: {
    Name: string;
    District: string;
    State: string;
  }[] | null;
}

/**
 * Fetches city and state from an Indian pincode.
 * @param pincode The 6-digit pincode string.
 * @returns An object with city and state, null if invalid pincode, or undefined if network error.
 */
export const fetchLocationByPincode = async (pincode: string): Promise<{ city: string; state: string } | null | undefined> => {
  if (pincode.length !== 6 || !/^\d{6}$/.test(pincode)) {
    return null;
  }
  try {
    const response = await fetch(`https://api.postalpincode.in/pincode/${pincode}`);
    if (!response.ok) return undefined; // Network/Server error
    
    const data: PincodeData[] = await response.json();

    if (data && data[0] && data[0].Status === 'Success' && data[0].PostOffice && data[0].PostOffice.length > 0) {
      const postOffice = data[0].PostOffice[0];
      return {
        city: postOffice.District,
        state: postOffice.State,
      };
    }
    return null; // Logic: returns null if API says not found (Status != Success)
  } catch (error) {
    console.error('Failed to fetch pincode data:', error);
    return undefined; // Logic: returns undefined if Network Error (don't show invalid error)
  }
};


// --- VALIDATION FUNCTIONS ---

/**
 * Computes the official 15th-character Mod-36 GSTIN checksum digit.
 */
export const computeGstinChecksum = (first14: string): string => {
    let sum = 0;
    for (let i = 0; i < 14; i++) {
        const codePoint = GSTIN_CHARSET.indexOf(first14[i]);
        if (codePoint === -1) return '';
        const factor = i % 2 === 0 ? 1 : 2;
        const product = codePoint * factor;
        sum += Math.floor(product / 36) + (product % 36);
    }
    const checkCodePoint = (36 - (sum % 36)) % 36;
    return GSTIN_CHARSET[checkCodePoint];
};

/**
 * Extracts the embedded 10-character PAN (characters 3–12) from a valid GSTIN.
 */
export const extractPanFromGstin = (gstin: string): string => {
    const clean = (gstin || '').trim().toUpperCase();
    return clean.length >= 12 ? clean.slice(2, 12) : '';
};

/**
 * Maps the 2-digit GSTIN state code prefix to the Indian state name.
 */
export const getStateFromGstin = (gstin: string): string | null => {
    const clean = (gstin || '').trim().toUpperCase();
    if (clean.length < 2) return null;
    return GST_CODE_TO_STATE[clean.slice(0, 2)] || null;
};

/**
 * Validates an Indian GSTIN:
 * 1. 15-character structure
 * 2. Official Indian GST State Code (01–38, 97, 99)
 * 3. Official 15th-digit Mod-36 Checksum
 * 4. Optional consistency check against selected State and PAN
 */
export const validateGstin = (
    gstin: string,
    options?: { expectedState?: string; expectedPan?: string }
): string | null => {
    if (!gstin) return null;
    const clean = gstin.trim().toUpperCase();

    if (!GSTIN_REGEX.test(clean)) {
        return 'Invalid GSTIN format. Must be 15 characters (e.g. 27AABCU9603R1ZM).';
    }

    const stateCode = clean.slice(0, 2);
    if (!VALID_GST_STATE_CODES.has(stateCode)) {
        return `Invalid GST state code "${stateCode}".`;
    }

    const expectedCheckDigit = computeGstinChecksum(clean.slice(0, 14));
    if (clean[14] !== expectedCheckDigit) {
        return 'Invalid GSTIN checksum digit. Please double-check your 15-digit GSTIN.';
    }

    if (options?.expectedPan) {
        const cleanPan = options.expectedPan.trim().toUpperCase();
        if (PAN_REGEX.test(cleanPan) && clean.slice(2, 12) !== cleanPan) {
            return `GSTIN PAN (${clean.slice(2, 12)}) does not match your entered PAN (${cleanPan}).`;
        }
    }

    if (options?.expectedState) {
        const expectedCode = STATE_TO_GST_CODE[options.expectedState];
        if (expectedCode && stateCode !== expectedCode) {
            return `GSTIN state code (${stateCode}) does not match selected state (${options.expectedState} - ${expectedCode}).`;
        }
    }

    return null;
};

/**
 * Validates a PAN card number format.
 * @param pan The PAN string to validate.
 * @returns An error message string if invalid, otherwise null.
 */
export const validatePan = (pan: string): string | null => {
    if (pan && !PAN_REGEX.test(pan)) {
        return 'Invalid PAN format. Should be like ABCDE1234F.';
    }
    return null;
};

/**
 * Validates an IFSC code format.
 * @param ifsc The IFSC string to validate.
 * @returns An error message string if invalid, otherwise null.
 */
export const validateIfsc = (ifsc: string): string | null => {
    if (ifsc && !IFSC_REGEX.test(ifsc)) {
        return 'Invalid IFSC format. Should be like ABCD0123456.';
    }
    return null;
};

/**
 * Validates an email address format.
 * @param email The email string to validate.
 * @returns An error message string if invalid, otherwise null.
 */
export const validateEmail = (email: string): string | null => {
    if (email && !EMAIL_REGEX.test(email)) {
        return 'Please enter a valid email address.';
    }
    return null;
};

/**
 * Validates a required field.
 * @param value The value to check.
 * @returns An error message string if empty, otherwise null.
 */
export const validateRequired = (value: string | number): string | null => {
    if (value === '' || value === null || value === undefined) {
        return 'This field is required.';
    }
     if (typeof value === 'number' && isNaN(value)) {
        return 'This field is required.';
    }
    return null;
};

/**
 * Validates that a number is non-negative.
 * @param value The number to check.
 * @returns An error message string if negative, otherwise null.
 */
export const validateNonNegative = (value: number | string): string | null => {
    const num = typeof value === 'string' ? parseFloat(value) : value;
    if (!isNaN(num) && num < 0) {
        return 'Value cannot be negative.';
    }
    return null;
};

/**
 * Validates password strength.
 * @param password The password string to validate.
 * @returns An error message string if weak, otherwise null.
 */
export const validatePasswordStrength = (password: string): string | null => {
    if (password.length < 8) return 'Password must be at least 8 characters long.';
    if (!/[a-z]/.test(password)) return 'Must contain at least one lowercase letter.';
    if (!/[A-Z]/.test(password)) return 'Must contain at least one uppercase letter.';
    if (!/\d/.test(password)) return 'Must contain at least one number.';
    if (!/[@$!%*?&]/.test(password)) return 'Must contain at least one special character (@$!%*?&).';
    return null;
};
