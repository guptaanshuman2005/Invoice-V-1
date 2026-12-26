/**
 * Dynamic per-route / per-view Document Title, Meta Description & Canonical URL helper.
 * Ensures every screen (Landing, Demo, Privacy, Terms, 404, Dashboard, Invoices, etc.)
 * exposes accurate SEO metadata to search engines, browsers, and analytics.
 */

export interface PageMeta {
  title: string;
  description: string;
  canonicalPath?: string;
  noIndex?: boolean;
}

const DEFAULT_META: PageMeta = {
  title: 'InvoiceProIn — Free GST Billing, Invoicing & Party Khata Software for India',
  description:
    'Create GST-compliant Tax Invoices, Delivery Challans, Proforma Invoices & Party Khata statements in seconds. Built for Indian SMEs with UPI QR codes & GSTR reports.',
  canonicalPath: '/',
};

const VIEW_META: Record<string, PageMeta> = {
  Landing: DEFAULT_META,
  Demo: {
    title: 'Interactive GST Billing Demo (No Signup) — InvoiceProIn',
    description:
      'Try InvoiceProIn live with zero signup. Test GST Tax Invoices, Party Khata statements, 5 PDF templates, UPI QR codes, and GSTR-1/3B summaries.',
    canonicalPath: '/demo',
  },
  PrivacyPolicy: {
    title: 'Privacy Policy — InvoiceProIn',
    description:
      'Learn how InvoiceProIn protects your GST billing, client, and business data with encryption and 1-click full workspace export.',
    canonicalPath: '/privacy',
  },
  TermsOfService: {
    title: 'Terms of Service, Cancellations & Refunds — InvoiceProIn',
    description:
      'Read InvoiceProIn terms of service, INR subscription pricing, cancellation policy, and 7-day refund terms.',
    canonicalPath: '/terms',
  },
  NotFound: {
    title: '404 Page Not Found — InvoiceProIn',
    description: 'The page you requested could not be found on InvoiceProIn.',
    noIndex: true,
  },
  Auth: {
    title: 'Sign In or Create Free Account — InvoiceProIn',
    description:
      'Sign in with Google or email to access your InvoiceProIn GST billing workspace and cloud-synced invoices.',
    canonicalPath: '/',
    noIndex: true,
  },
  Dashboard: {
    title: 'Dashboard — InvoiceProIn GST Billing',
    description: 'Track revenue, GST collected, receivables aging, and business KPIs in InvoiceProIn.',
    noIndex: true,
  },
  Invoices: {
    title: 'GST Invoices & Receipts — InvoiceProIn',
    description: 'Manage Tax Invoices, Delivery Challans, Proforma Invoices, Credit Notes, and Payment Receipts.',
    noIndex: true,
  },
  NewInvoice: {
    title: 'Create New GST Invoice — InvoiceProIn',
    description: 'Generate a GST-compliant Tax Invoice, Delivery Challan, or Proforma Invoice with UPI QR.',
    noIndex: true,
  },
  Quotations: {
    title: 'Quotations & Estimates — InvoiceProIn',
    description: 'Create and convert client quotations into GST Tax Invoices in one click.',
    noIndex: true,
  },
  Clients: {
    title: 'Clients & Party Khata Ledger — InvoiceProIn',
    description: 'Manage GSTIN clients, Party Khata running balances, and WhatsApp ledger statements.',
    noIndex: true,
  },
  Inventory: {
    title: 'Inventory & Stock Management — InvoiceProIn',
    description: 'Track product SKUs, HSN codes, stock levels, and automatic invoice depletion.',
    noIndex: true,
  },
  Expenses: {
    title: 'Business Expenses & ITC — InvoiceProIn',
    description: 'Record business expenses and input tax credit (ITC) for accurate P&L reporting.',
    noIndex: true,
  },
  GstReports: {
    title: 'GSTR-1 & GSTR-3B Reports — InvoiceProIn',
    description: 'Export CA-ready GSTR-1, GSTR-3B, and HSN summary reports for Indian GST filing.',
    noIndex: true,
  },
  Settings: {
    title: 'Company Settings, Billing & Data Backup — InvoiceProIn',
    description: 'Configure GSTIN profile, bank accounts, invoice templates, Cashfree plans, and 1-click JSON backups.',
    noIndex: true,
  },
};

export function applyPageSeo(viewKey: string) {
  if (typeof document === 'undefined') return;
  const meta = VIEW_META[viewKey] || DEFAULT_META;

  document.title = meta.title;

  let descEl = document.querySelector<HTMLMetaElement>('meta[name="description"]');
  if (!descEl) {
    descEl = document.createElement('meta');
    descEl.name = 'description';
    document.head.appendChild(descEl);
  }
  descEl.content = meta.description;

  let robotsEl = document.querySelector<HTMLMetaElement>('meta[name="robots"]');
  if (!robotsEl) {
    robotsEl = document.createElement('meta');
    robotsEl.name = 'robots';
    document.head.appendChild(robotsEl);
  }
  robotsEl.content = meta.noIndex
    ? 'noindex, nofollow'
    : 'index, follow, max-image-preview:large, max-snippet:-1, max-video-preview:-1';

  if (meta.canonicalPath) {
    let canonicalEl = document.querySelector<HTMLLinkElement>('link[rel="canonical"]');
    if (!canonicalEl) {
      canonicalEl = document.createElement('link');
      canonicalEl.rel = 'canonical';
      document.head.appendChild(canonicalEl);
    }
    canonicalEl.href = `https://www.invoiceproin.com${meta.canonicalPath}`;
  }
}
