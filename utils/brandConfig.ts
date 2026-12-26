/**
 * Centralized brand, domain, and support contact configuration for InvoiceProIn.
 * Update VITE_SITE_URL / VITE_SUPPORT_EMAIL / VITE_BILLING_EMAIL in Slate env vars
 * (or update the defaults below once the custom .in domain is mapped).
 */
export const BRAND_CONFIG = {
  appName: 'InvoiceProIn',
  tagline: 'GST Billing, Invoicing & Khata Software for Indian SMEs',
  siteUrl: (import.meta.env.VITE_SITE_URL as string) || 'https://invoicein.onslate.in',
  supportEmail: (import.meta.env.VITE_SUPPORT_EMAIL as string) || 'support@invoiceproin.in',
  billingEmail: (import.meta.env.VITE_BILLING_EMAIL as string) || 'billing@invoiceproin.in',
  country: 'India',
  currency: 'INR',
  legalJurisdiction: 'India',
} as const;
