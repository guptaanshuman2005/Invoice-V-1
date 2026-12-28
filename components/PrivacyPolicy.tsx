import React from 'react';
import { ArrowLeft } from 'lucide-react';
import { BRAND_CONFIG } from '../utils/brandConfig';

interface PrivacyPolicyProps {
  onBack: () => void;
}

const PrivacyPolicy: React.FC<PrivacyPolicyProps> = ({ onBack }) => {
  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-900 py-12 px-4 sm:px-6 lg:px-8">
      <div className="max-w-3xl mx-auto bg-white dark:bg-slate-800 rounded-2xl shadow-xl overflow-hidden border border-slate-200 dark:border-slate-700">
        <div className="p-8 sm:p-10">
          <button
            onClick={onBack}
            className="flex items-center text-slate-500 hover:text-slate-700 dark:text-slate-400 dark:hover:text-slate-200 mb-6 transition-colors"
          >
            <ArrowLeft className="w-4 h-4 mr-2" />
            Back
          </button>

          <h1 className="text-3xl font-bold text-slate-900 dark:text-white mb-2">
            Privacy Policy — {BRAND_CONFIG.appName}
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mb-8">
            Last updated: December 28, 2026 &middot; Website:{' '}
            <a
              href={BRAND_CONFIG.siteUrl}
              className="text-indigo-600 dark:text-indigo-400 hover:underline"
            >
              {BRAND_CONFIG.siteUrl}
            </a>
          </p>

          <div className="space-y-6 text-sm sm:text-base text-slate-700 dark:text-slate-300 leading-relaxed">
            <section>
              <h2 className="text-xl font-semibold text-slate-900 dark:text-white mb-2">
                1. Overview
              </h2>
              <p>
                <strong>{BRAND_CONFIG.appName}</strong> is a cloud-based GST billing, invoicing,
                Party Khata ledger, and business management platform for Indian businesses,
                traders, and freelancers. This Privacy Policy explains how we collect, use, store,
                and protect your personal and business information when you visit{' '}
                {BRAND_CONFIG.siteUrl} or use our application.
              </p>
            </section>

            <section>
              <h2 className="text-xl font-semibold text-slate-900 dark:text-white mb-2">
                2. Information We Collect
              </h2>
              <ul className="list-disc pl-5 space-y-1.5">
                <li>
                  <strong>Account &amp; Authentication Information:</strong> When you create an
                  account using email/password or <strong>Sign in with Google</strong>, we receive
                  your full name, email address, unique user identifier, and (for Google Sign-In)
                  your public profile photo URL. We only request basic identity scopes
                  (<code>openid</code>, <code>email</code>, and <code>profile</code>) and never
                  access your Gmail, Drive, Contacts, or Calendar.
                </li>
                <li>
                  <strong>Business &amp; Billing Data:</strong> Company details you enter (name,
                  address, GSTIN, PAN, Udyam number, bank/UPI details, uploaded logos and
                  signatures), client records, items/inventory, expenses, quotations, and invoices
                  needed to generate your GST documents.
                </li>
                <li>
                  <strong>Subscription &amp; Payment Metadata:</strong> When you upgrade to a paid
                  plan or purchase invoice add-ons, payment processing is handled securely by{' '}
                  <strong>Cashfree Payments</strong>. We store only order IDs, plan tiers, payment
                  status, and billing periods — never raw card numbers, CVVs, or UPI PINs.
                </li>
                <li>
                  <strong>Usage &amp; Diagnostics Data:</strong> Privacy-masked product analytics
                  and performance telemetry (such as page views and error events) to keep the
                  platform reliable and fast. We never send invoice contents or personal financial
                  data to analytics tools.
                </li>
              </ul>
            </section>

            <section>
              <h2 className="text-xl font-semibold text-slate-900 dark:text-white mb-2">
                3. How We Use Your Information &amp; Google User Data
              </h2>
              <ul className="list-disc pl-5 space-y-1.5">
                <li>Authenticate your account securely and maintain your cloud workspace.</li>
                <li>Generate GST-compliant Tax Invoices, Delivery Challans, Quotations, Party Khata ledgers, and GSTR-1/3B summaries.</li>
                <li>Send essential transactional emails (email verification, password resets, welcome messages, payment receipts, and invoices you explicitly share with clients).</li>
                <li>Provide customer support, prevent fraud, and enforce subscription quotas.</li>
              </ul>
              <p className="mt-3">
                <strong>Google API Services User Data Policy:</strong> {BRAND_CONFIG.appName}&rsquo;s
                use and transfer to any other app of information received from Google APIs adheres
                to the Google API Services User Data Policy, including the Limited Use
                requirements. We do <strong>not</strong> sell, rent, or trade your personal or
                Google user data, and we do <strong>not</strong> use it for advertising.
              </p>
            </section>

            <section>
              <h2 className="text-xl font-semibold text-slate-900 dark:text-white mb-2">
                4. Third-Party Infrastructure &amp; Service Providers
              </h2>
              <p className="mb-2">
                We rely on vetted infrastructure partners strictly to operate {BRAND_CONFIG.appName}:
              </p>
              <ul className="list-disc pl-5 space-y-1.5">
                <li><strong>Firebase Authentication (Google):</strong> Secure email/password and Google Sign-In authentication.</li>
                <li><strong>Zoho Catalyst (India Data Center):</strong> Encrypted cloud database storage and object storage for uploaded company logos and signatures.</li>
                <li><strong>Cashfree Payments:</strong> PCI-DSS compliant subscription and add-on payment processing in INR.</li>
                <li><strong>Resend:</strong> Transactional email delivery from <code>invoiceproin.com</code>.</li>
                <li><strong>Google Analytics 4 &amp; Microsoft Clarity:</strong> Masked usage analytics to improve usability (form inputs and workspace contents are masked).</li>
              </ul>
            </section>

            <section>
              <h2 className="text-xl font-semibold text-slate-900 dark:text-white mb-2">
                5. Data Security &amp; Tenant Isolation
              </h2>
              <p>
                All traffic between your browser and our servers is encrypted over HTTPS (TLS).
                Every workspace API request is verified server-side with your Firebase ID token so
                each user can access only their own business records. Uploaded images are strictly
                validated and stored as read-only assets.
              </p>
            </section>

            <section>
              <h2 className="text-xl font-semibold text-slate-900 dark:text-white mb-2">
                6. Data Retention, Export &amp; Deletion Rights
              </h2>
              <p>
                You retain full ownership of your business records and may export a complete JSON
                workspace backup or CSV registers anytime from <em>Settings &rarr; Data &amp; Backup</em>.
                We retain your data only while your account remains active or as required by
                applicable Indian law. You may request permanent deletion of your account and all
                associated cloud data by emailing us from your registered address; we will process
                verified requests within <strong>7 business days</strong>.
              </p>
            </section>

            <section>
              <h2 className="text-xl font-semibold text-slate-900 dark:text-white mb-2">
                7. Changes to This Policy &amp; Contact Us
              </h2>
              <p>
                We may update this Privacy Policy as our platform evolves. The latest version is
                always available at{' '}
                <a
                  href={`${BRAND_CONFIG.siteUrl}/privacy`}
                  className="text-indigo-600 dark:text-indigo-400 hover:underline"
                >
                  {BRAND_CONFIG.siteUrl}/privacy
                </a>
                . For any privacy questions, data exports, or deletion requests, contact us at{' '}
                <a
                  href={`mailto:${BRAND_CONFIG.supportEmail}`}
                  className="text-indigo-600 dark:text-indigo-400 hover:underline font-medium"
                >
                  {BRAND_CONFIG.supportEmail}
                </a>
                .
              </p>
            </section>
          </div>
        </div>
      </div>
    </div>
  );
};

export default PrivacyPolicy;
