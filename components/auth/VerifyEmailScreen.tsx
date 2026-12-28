import React, { useState, useEffect } from 'react';
import { Mail, RefreshCw, CheckCircle2, LogOut, AlertCircle } from 'lucide-react';
import Button from '../common/Button';
import { reloadFirebaseUser, resendVerificationEmail } from '../../utils/firebaseAuth';
import { sendWelcomeEmail } from '../../utils/emailService';
import { toast } from 'sonner';

interface VerifyEmailScreenProps {
  userId: string;
  email: string;
  userName?: string;
  onLogout: () => void;
}

const RESEND_COOLDOWN_SECONDS = 60;

const VerifyEmailScreen: React.FC<VerifyEmailScreenProps> = ({
  userId,
  email,
  userName,
  onLogout,
}) => {
  const [isChecking, setIsChecking] = useState(false);
  const [isResending, setIsResending] = useState(false);
  const [cooldown, setCooldown] = useState(0);
  const [statusError, setStatusError] = useState('');
  const [resendSuccess, setResendSuccess] = useState('');

  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = window.setInterval(() => {
      setCooldown((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [cooldown]);

  const handleCheckVerified = async () => {
    setStatusError('');
    setResendSuccess('');
    setIsChecking(true);
    try {
      const { user, verified, error } = await reloadFirebaseUser();
      if (error) {
        setStatusError(error);
        return;
      }
      if (verified && user) {
        toast.success('Email verified! Welcome to InvoiceProIn.');
        const welcomeFlagKey = `invoicepro_welcome_sent_${userId}`;
        try {
          if (!localStorage.getItem(welcomeFlagKey)) {
            localStorage.setItem(welcomeFlagKey, '1');
            void sendWelcomeEmail({ to: user.email || email, userName: user.name || userName });
          }
        } catch {
          void sendWelcomeEmail({ to: user.email || email, userName: user.name || userName });
        }
      } else {
        setStatusError(
          'Your email is not verified yet. Please click the link we sent to your inbox (and check Spam/Junk), then try again.'
        );
      }
    } finally {
      setIsChecking(false);
    }
  };

  const handleResend = async () => {
    if (cooldown > 0 || isResending) return;
    setStatusError('');
    setResendSuccess('');
    setIsResending(true);
    try {
      const { sent, error } = await resendVerificationEmail();
      if (sent) {
        setResendSuccess(`Verification link sent to ${email}. Please check your inbox and Spam folder.`);
        setCooldown(RESEND_COOLDOWN_SECONDS);
        toast.success('Verification email sent.');
      } else {
        setStatusError(error || 'Failed to resend verification email.');
      }
    } finally {
      setIsResending(false);
    }
  };

  return (
    <div className="flex min-h-screen w-full bg-[#F8F9FB] dark:bg-[#0B0C0E] font-sans selection:bg-indigo-600 selection:text-white items-center justify-center p-4">
      <div className="w-full max-w-md space-y-6 animate-in fade-in zoom-in-95 duration-300">
        {/* Brand Header */}
        <div className="flex items-center justify-center gap-2.5">
          <img
            src="/icons/icon-192.png"
            alt="InvoiceProIn Logo"
            width={36}
            height={36}
            className="h-9 w-9 rounded-xl shadow-xs object-contain shrink-0"
          />
          <span className="font-bold tracking-tight text-zinc-900 dark:text-white text-2xl flex items-center">
            InvoicePro<span className="text-indigo-600 dark:text-indigo-400 font-bold ml-0.5">In</span>
          </span>
        </div>

        {/* Verification Card */}
        <div className="glass-panel p-7 sm:p-8 rounded-2xl border border-zinc-200 dark:border-zinc-800 shadow-sm text-center space-y-5">
          <div className="w-14 h-14 bg-indigo-50 dark:bg-indigo-950/40 border border-indigo-200 dark:border-indigo-800/50 rounded-full flex items-center justify-center mx-auto">
            <Mail className="w-7 h-7 text-indigo-600 dark:text-indigo-400" strokeWidth={2.2} />
          </div>

          <div className="space-y-2">
            <h1 className="text-xl sm:text-2xl font-bold text-zinc-900 dark:text-white tracking-tight">
              Verify Your Email
            </h1>
            <p className="text-xs sm:text-sm text-zinc-600 dark:text-zinc-400 leading-relaxed">
              We sent a verification link to{' '}
              <strong className="text-zinc-900 dark:text-white font-semibold break-all">
                {email}
              </strong>
              . Click the link in that email to activate your account before entering InvoiceProIn.
            </p>
          </div>

          {statusError && (
            <div
              role="alert"
              className="flex items-start gap-2.5 p-3 bg-rose-50 dark:bg-rose-950/30 text-rose-700 dark:text-rose-300 text-xs font-medium rounded-xl text-left border border-rose-200 dark:border-rose-900/40"
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{statusError}</span>
            </div>
          )}

          {resendSuccess && (
            <div
              role="status"
              className="flex items-start gap-2.5 p-3 bg-emerald-50 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-300 text-xs font-medium rounded-xl text-left border border-emerald-200 dark:border-emerald-900/40"
            >
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{resendSuccess}</span>
            </div>
          )}

          <div className="space-y-2.5 pt-1">
            <Button
              type="button"
              onClick={handleCheckVerified}
              disabled={isChecking}
              className="w-full !py-2.5 text-sm font-semibold rounded-xl flex items-center justify-center gap-2"
            >
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>{isChecking ? 'Checking...' : "I've Verified — Continue"}</span>
            </Button>

            <Button
              type="button"
              variant="secondary"
              onClick={handleResend}
              disabled={isResending || cooldown > 0}
              className="w-full !py-2.5 text-xs font-semibold rounded-xl flex items-center justify-center gap-2"
            >
              <RefreshCw className={`w-3.5 h-3.5 shrink-0 ${isResending ? 'animate-spin' : ''}`} />
              <span>
                {isResending
                  ? 'Sending...'
                  : cooldown > 0
                  ? `Resend Email (${cooldown}s)`
                  : 'Resend Verification Email'}
              </span>
            </Button>
          </div>

          <div className="pt-3 border-t border-zinc-200 dark:border-zinc-800 space-y-2">
            <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
              Didn&apos;t see it? Check your Spam/Junk or Promotions folder.
            </p>
            <button
              type="button"
              onClick={onLogout}
              className="inline-flex items-center justify-center gap-1.5 text-xs font-semibold text-zinc-600 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-white transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 rounded-md px-2 py-1"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>Sign Out / Use Different Email</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

export default VerifyEmailScreen;
