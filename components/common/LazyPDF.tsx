import React, { Suspense, useState } from 'react';
import type { Company, Invoice } from '../../types';
import type { LazyInvoicePDFViewerProps } from './InvoicePDFViewerImpl';
import Button from './Button';
import { toast } from 'sonner';

const InvoicePDFViewerImpl = React.lazy(() => import('./InvoicePDFViewerImpl'));

export const LazyInvoicePDFViewer: React.FC<LazyInvoicePDFViewerProps> = (props) => (
  <Suspense
    fallback={
      <div className="w-full h-full flex flex-col items-center justify-center gap-3 text-slate-500 dark:text-slate-400">
        <div className="w-7 h-7 border-2 border-indigo-500 border-t-transparent rounded-full animate-spin" />
        <span className="text-xs font-medium">Loading PDF preview engine…</span>
      </div>
    }
  >
    <InvoicePDFViewerImpl {...props} />
  </Suspense>
);

interface LazyPDFDownloadButtonProps {
  invoice: Invoice;
  company: Company;
  documentTitle?: string;
  fileName: string;
  numberToWords: (num: number) => string;
}

export const LazyPDFDownloadButton: React.FC<LazyPDFDownloadButtonProps> = ({
  invoice,
  company,
  documentTitle = 'Invoice',
  fileName,
  numberToWords,
}) => {
  const [isGenerating, setIsGenerating] = useState(false);

  const handleDownload = async () => {
    setIsGenerating(true);
    try {
      const [{ pdf }, { InvoicePDF }] = await Promise.all([
        import('@react-pdf/renderer'),
        import('../InvoicePDF'),
      ]);
      const blob = await pdf(
        <InvoicePDF
          invoice={invoice}
          company={company}
          documentTitle={documentTitle}
          numberToWords={numberToWords}
        />
      ).toBlob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = fileName;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
    } catch (err) {
      console.error('Failed to generate PDF:', err);
      toast.error('Could not generate PDF. Please try again.');
    } finally {
      setIsGenerating(false);
    }
  };

  return (
    <Button onClick={handleDownload} disabled={isGenerating}>
      {isGenerating ? 'Preparing PDF…' : 'Download PDF'}
    </Button>
  );
};
