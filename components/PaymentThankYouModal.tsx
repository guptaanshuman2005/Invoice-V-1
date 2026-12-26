import React from 'react';
import { CheckCircle2, Sparkles, ArrowRight, Receipt, Calendar, ShieldCheck } from 'lucide-react';
import Modal from './common/Modal';
import Button from './common/Button';

export interface PaymentConfirmationDetails {
  planName: string;
  amount: number;
  invoiceLimit: number;
  orderId: string;
  validUntil: string;
}

interface PaymentThankYouModalProps {
  isOpen: boolean;
  onClose: () => void;
  details: PaymentConfirmationDetails | null;
  onCreateInvoice?: () => void;
}

const PaymentThankYouModal: React.FC<PaymentThankYouModalProps> = ({
  isOpen,
  onClose,
  details,
  onCreateInvoice,
}) => {
  if (!details) return null;

  const formattedValidUntil = new Date(details.validUntil).toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });

  return (
    <Modal isOpen={isOpen} onClose={onClose} title="Subscription Activated" size="sm" allowMaximize={false}>
      <div className="p-6 text-center space-y-5">
        <div className="mx-auto w-14 h-14 rounded-2xl bg-emerald-100 dark:bg-emerald-950/50 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shadow-xs">
          <CheckCircle2 className="w-8 h-8" />
        </div>

        <div>
          <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 text-[11px] font-semibold mb-2">
            <Sparkles className="w-3 h-3" /> Payment Verified
          </div>
          <h3 className="text-xl font-bold text-zinc-900 dark:text-white">
            Thank you for upgrading!
          </h3>
          <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-1">
            Your <strong className="text-zinc-800 dark:text-zinc-200">{details.planName}</strong> plan is now active.
          </p>
        </div>

        <div className="bg-zinc-50 dark:bg-zinc-900/60 border border-zinc-200/80 dark:border-zinc-800 rounded-xl p-4 space-y-2.5 text-left text-xs">
          <div className="flex justify-between items-center">
            <span className="text-zinc-500 flex items-center gap-1.5"><Receipt className="w-3.5 h-3.5" /> Amount Paid</span>
            <span className="font-bold font-mono text-zinc-900 dark:text-white">₹{details.amount.toLocaleString('en-IN')}</span>
          </div>
          <div className="flex justify-between items-center">
            <span className="text-zinc-500 flex items-center gap-1.5"><Sparkles className="w-3.5 h-3.5" /> Invoice Quota</span>
            <span className="font-bold text-emerald-600 dark:text-emerald-400">{details.invoiceLimit.toLocaleString('en-IN')} Invoices</span>
          </div>
          <div className="flex justify-between items-center">
            <span className="text-zinc-500 flex items-center gap-1.5"><Calendar className="w-3.5 h-3.5" /> Valid Until</span>
            <span className="font-semibold text-zinc-800 dark:text-zinc-200">{formattedValidUntil}</span>
          </div>
          <div className="flex justify-between items-center pt-2 border-t border-zinc-200/80 dark:border-zinc-800">
            <span className="text-zinc-500 flex items-center gap-1.5"><ShieldCheck className="w-3.5 h-3.5" /> Order ID</span>
            <span className="font-mono text-[11px] text-zinc-600 dark:text-zinc-400 truncate max-w-[170px]" title={details.orderId}>
              {details.orderId}
            </span>
          </div>
        </div>

        <div className="flex flex-col sm:flex-row gap-2.5 pt-1">
          <Button variant="secondary" onClick={onClose} className="w-full text-xs !py-2.5">
            Close
          </Button>
          {onCreateInvoice && (
            <Button
              variant="primary"
              onClick={() => {
                onClose();
                onCreateInvoice();
              }}
              className="w-full text-xs !py-2.5 flex items-center justify-center gap-1.5"
            >
              <span>Create Invoice</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </Button>
          )}
        </div>
      </div>
    </Modal>
  );
};

export default PaymentThankYouModal;
