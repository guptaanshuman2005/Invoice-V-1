import React from 'react';
import { ArrowLeft, Home, Sparkles } from 'lucide-react';
import Button from './common/Button';
import { BRAND_CONFIG } from '../utils/brandConfig';

interface NotFoundProps {
  onGoHome: () => void;
  onExploreDemo?: () => void;
}

const NotFound: React.FC<NotFoundProps> = ({ onGoHome, onExploreDemo }) => {
  return (
    <div className="min-h-screen bg-white dark:bg-[#0B0C0E] text-zinc-900 dark:text-zinc-100 flex flex-col items-center justify-center px-6 py-16 text-center">
      <div className="max-w-md w-full">
        <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-indigo-500/10 border border-indigo-500/20 text-indigo-600 dark:text-indigo-400 text-xs font-semibold mb-6">
          Error 404
        </div>
        <h1 className="text-4xl sm:text-5xl font-bold tracking-tight text-zinc-900 dark:text-white mb-4">
          Page not found
        </h1>
        <p className="text-sm text-zinc-600 dark:text-zinc-400 leading-relaxed mb-8">
          The URL you opened does not exist on <strong className="text-zinc-900 dark:text-white">{BRAND_CONFIG.appName}</strong>. Return to the homepage to create GST invoices, Party Khata statements, and GSTR reports.
        </p>

        <div className="flex flex-col sm:flex-row items-center justify-center gap-3">
          <Button onClick={onGoHome} className="w-full sm:w-auto justify-center gap-2">
            <Home className="w-4 h-4" />
            Back to Home
          </Button>
          {onExploreDemo && (
            <Button variant="secondary" onClick={onExploreDemo} className="w-full sm:w-auto justify-center gap-2">
              <Sparkles className="w-4 h-4" />
              Try Interactive Demo
            </Button>
          )}
        </div>

        <p className="mt-10 text-xs text-zinc-500 dark:text-zinc-500">
          Need assistance? Email{' '}
          <a
            href={`mailto:${BRAND_CONFIG.supportEmail}`}
            className="text-indigo-600 dark:text-indigo-400 hover:underline font-medium"
          >
            {BRAND_CONFIG.supportEmail}
          </a>
        </p>

        <button
          type="button"
          onClick={onGoHome}
          className="mt-6 inline-flex items-center gap-1.5 text-xs text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200 transition-colors"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          Go to www.invoiceproin.com
        </button>
      </div>
    </div>
  );
};

export default NotFound;
