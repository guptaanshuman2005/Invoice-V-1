import React from 'react';
import { PDFViewer } from '@react-pdf/renderer';
import { InvoicePDF } from '../InvoicePDF';
import type { Company, Invoice } from '../../types';

export interface LazyInvoicePDFViewerProps {
  invoice: Invoice;
  company: Company;
  documentTitle?: string;
  numberToWords: (num: number) => string;
  showToolbar?: boolean;
  borderRadius?: string;
}

const InvoicePDFViewerImpl: React.FC<LazyInvoicePDFViewerProps> = ({
  invoice,
  company,
  documentTitle,
  numberToWords,
  showToolbar = true,
  borderRadius,
}) => {
  return (
    <PDFViewer
      width="100%"
      height="100%"
      style={{ border: 'none', ...(borderRadius ? { borderRadius } : {}) }}
      showToolbar={showToolbar}
    >
      <InvoicePDF
        invoice={invoice}
        company={company}
        documentTitle={documentTitle}
        numberToWords={numberToWords}
      />
    </PDFViewer>
  );
};

export default InvoicePDFViewerImpl;
