
import React, { useState, useMemo, useRef, useEffect } from 'react';
import { PDFDownloadLink, PDFViewer } from '@react-pdf/renderer';
import type { Invoice, Company, BankAccount, RecurringInvoice, RecurringFrequency, InvoiceItem, InvoicePayment } from '../types';
import Button from './common/Button';
import Input from './common/Input';
import Modal from './common/Modal';
import { arrayToCSV, downloadCSV, generateGSTR1CSV, generateGSTR3BCSV } from '../utils/csvExport';
import { MessageCircle, FileText, Download, Trash2, CheckCircle, Clock, AlertCircle, Filter, ChevronDown, Share2, Printer, MoreVertical, Repeat, Calendar, Play, Pause, Edit, Plus, CreditCard, Receipt } from 'lucide-react';
import { InvoicePDF } from './InvoicePDF';
import { Dropdown } from './common/Dropdown';
import { sendInvoiceViaWhatsApp, sendPaymentReminderViaWhatsApp } from '../utils/whatsapp';
import { sendInvoiceEmail } from '../utils/emailService';
import { toast } from 'sonner';
import { RecordPaymentModal } from './RecordPaymentModal';
import { getInvoicePaymentSummary, printPaymentReceipt, sharePaymentReceiptWhatsApp, printAllReceiptsSummary, shareAllReceiptsWhatsApp } from '../utils/invoiceUtils';
import { getFinancialYear } from '../utils/subscriptionUtils';

// --- Icons ---
const WhatsAppIcon = () => <MessageCircle className="w-4 h-4" />;
const EmptyStateIllustration = () => (
    <FileText className="w-64 h-64 mx-auto text-slate-200 dark:text-slate-700" strokeWidth={0.5} />
);

// --- Number to Words ---
export const numberToWords = (num: number): string => {
    const a = ['', 'one ', 'two ', 'three ', 'four ', 'five ', 'six ', 'seven ', 'eight ', 'nine ', 'ten ', 'eleven ', 'twelve ', 'thirteen ', 'fourteen ', 'fifteen ', 'sixteen ', 'seventeen ', 'eighteen ', 'nineteen '];
    const b = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];
    const inWords = (n: number): string => {
        if (n > 999999999) return 'overflow';
        let res = '';
        const lakhCrore = (num: number, divisor: number, word: string) => { const q = Math.floor(num/divisor); if(q>0){res+=inWords(q)+word; num%=divisor;} return num; };
        n = lakhCrore(n, 10000000, 'crore '); n = lakhCrore(n, 100000, 'lakh '); n = lakhCrore(n, 1000, 'thousand ');
        const hundreds = Math.floor(n/100); if(hundreds>0){res+=a[hundreds]+'hundred '; n%=100;}
        if(n>0){if(res!=='')res+='and '; res+=(n<20?a[n]:b[Math.floor(n/10)]+a[n%10]);}
        return res;
    };
    if (typeof num !== 'number') return '';
    let numStr = num.toFixed(2).toString();
    const [rupeesStr, paiseStr] = numStr.split('.');
    let rupees = parseInt(rupeesStr);
    let paise = parseInt(paiseStr);
    let output = inWords(rupees).trim() || 'Zero';
    let finalOutput = output.split(' ').map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(' ') + ' Rupees';
    if(paise > 0) finalOutput += ' and ' + inWords(paise).trim() + ' Paise';
    return finalOutput + ' Only';
};

// --- Invoice Templates ---

const ModernInvoiceContent: React.FC<{ invoice: Invoice, company: Company, documentTitle?: string }> = ({ invoice, company, documentTitle = 'Invoice' }) => {
    const selectedBankAccount = (company.bankAccounts || []).find(ba => ba.id === invoice.selectedBankAccountId);
    const currency = '₹';
    const docNumber = invoice.invoiceNumber || (invoice as any).quotationNumber;
    const dateLabel = documentTitle === 'Quotation' ? 'Date' : 'Invoice Date';
    const validUntilLabel = documentTitle === 'Quotation' ? 'Valid Until' : 'Due Date';
    const validUntilValue = documentTitle === 'Quotation' ? ((invoice as any).validUntil || invoice.dueDate) : invoice.dueDate;

    return (
        <div className="bg-white text-slate-900 font-sans text-sm leading-normal p-12 max-w-[210mm] mx-auto box-border h-full flex flex-col relative shadow-lg">
            {/* Professional Header */}
            <div className="flex justify-between items-start mb-8">
                <div className="flex gap-5">
                    {company.details?.logo ? (
                        <img src={company.details.logo} alt="Logo" className="h-24 w-24 object-contain rounded-lg" />
                    ) : (
                        <div className="h-24 w-24 bg-slate-100 rounded-lg flex items-center justify-center text-slate-400 font-bold text-2xl">{company.details?.name?.substring(0,2) || 'CO'}</div>
                    )}
                    <div className="mt-1">
                        <h1 className="text-2xl font-bold text-slate-900 tracking-tight">{company.details?.name || 'Company Name'}</h1>
                        <div className="text-sm text-slate-500 mt-1 space-y-0.5 max-w-xs">
                            <p>{company.details?.address || ''}</p>
                            <p>{company.details?.city || ''}{company.details?.city && company.details?.zip ? ' - ' : ''}{company.details?.zip || ''}</p>
                            <p>{company.details?.state || ''}</p>
                            <p className="mt-1">Tel: {company.details?.phone || 'N/A'} | {company.details?.email || 'N/A'}</p>
                            {company.details?.gstin && <p className="font-semibold text-slate-700">GSTIN: {company.details.gstin}</p>}
                        </div>
                    </div>
                </div>
                <div className="text-right">
                    <h2 className="text-5xl font-extrabold text-slate-100 uppercase tracking-wide leading-none absolute top-12 right-12 z-0 opacity-50">{documentTitle}</h2>
                    <div className="relative z-10 bg-white/90 backdrop-blur-sm p-4 rounded-xl border border-slate-200 shadow-sm mt-4">
                        <div className="grid grid-cols-2 gap-x-8 gap-y-1 text-left">
                            <span className="text-slate-500 font-medium text-xs uppercase">{documentTitle} No</span>
                            <span className="font-bold text-slate-900">{docNumber}</span>
                            <span className="text-slate-500 font-medium text-xs uppercase">{dateLabel}</span>
                            <span className="font-semibold">{invoice.issueDate}</span>
                            <span className="text-slate-500 font-medium text-xs uppercase">{validUntilLabel}</span>
                            <span className="font-semibold text-slate-900">{validUntilValue}</span>
                        </div>
                    </div>
                </div>
            </div>

            {/* Addresses */}
            <div className="flex gap-10 mb-10">
                <div className="flex-1">
                    <h3 className="text-xs font-bold text-slate-400 uppercase tracking-widest mb-3 pb-1 border-b border-slate-100">Bill To</h3>
                    <p className="font-bold text-lg text-slate-900">{invoice.client?.name || 'Unknown Client'}</p>
                    <div className="text-sm text-slate-600 mt-1 space-y-0.5">
                        <p>{invoice.client?.address || ''}</p>
                        <p>{invoice.client?.city || ''}{invoice.client?.city && invoice.client?.state ? ', ' : ''}{invoice.client?.state || ''} {invoice.client?.zip || ''}</p>
                        {invoice.client?.gstin && <p className="mt-1 font-medium text-slate-800 bg-slate-50 inline-block px-2 rounded">GSTIN: {invoice.client.gstin}</p>}
                    </div>
                </div>
                {invoice.shippingName && (
                    <div className="flex-1">
                        <h3 className="text-xs font-bold text-slate-400 uppercase tracking-widest mb-3 pb-1 border-b border-slate-100">Ship To</h3>
                        <p className="font-bold text-lg text-slate-900">{invoice.shippingName}</p>
                        <div className="text-sm text-slate-600 mt-1 space-y-0.5">
                            <p>{invoice.shippingAddress}</p>
                            <p>{invoice.shippingCity}, {invoice.shippingState} {invoice.shippingZip}</p>
                        </div>
                    </div>
                )}
            </div>

            {/* Items */}
            <div className="mb-8 overflow-hidden rounded-xl border border-slate-200">
                <table className="w-full text-sm">
                    <thead>
                        <tr className="bg-slate-50 text-slate-500 text-xs uppercase font-bold tracking-wider">
                            <th className="py-3 px-4 text-left w-10">#</th>
                            <th className="py-3 px-4 text-left">Item Description</th>
                            <th className="py-3 px-4 text-center w-24">HSN</th>
                            <th className="py-3 px-4 text-right w-20">Qty</th>
                            <th className="py-3 px-4 text-right w-24">Price</th>
                            <th className="py-3 px-4 text-right w-28">Amount</th>
                        </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 text-slate-700">
                        {invoice.items.map((item, index) => (
                            <tr key={index}>
                                <td className="py-3 px-4 align-top text-slate-400">{index + 1}</td>
                                <td className="py-3 px-4 align-top font-medium text-slate-900">{item.name}</td>
                                <td className="py-3 px-4 align-top text-center text-slate-500">{item.hsn || '-'}</td>
                                <td className="py-3 px-4 align-top text-right">{item.quantity} <span className="text-[10px] uppercase text-slate-400">{item.unit}</span></td>
                                <td className="py-3 px-4 align-top text-right">{item.price.toFixed(2)}</td>
                                <td className="py-3 px-4 align-top text-right font-bold text-slate-900">{(item.price * item.quantity).toFixed(2)}</td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            </div>

            {/* Footer Calculation */}
            <div className="flex gap-8 items-start break-inside-avoid mb-auto">
                <div className="flex-1 space-y-6">
                    <div className="bg-slate-50 p-4 rounded-xl border border-slate-100">
                        <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1">Total in Words</p>
                        <p className="text-sm font-bold text-slate-800 capitalize italic leading-relaxed">{numberToWords(invoice.grandTotal)}</p>
                    </div>
                    {selectedBankAccount && (
                        <div className="text-xs text-slate-500">
                            <p className="font-bold text-slate-700 uppercase tracking-wider mb-1">Bank Details</p>
                            <p>{selectedBankAccount.bankName} • {selectedBankAccount.accountNumber} • {selectedBankAccount.ifsc}</p>
                        </div>
                    )}
                </div>
                <div className="w-72 shrink-0">
                    <div className="bg-white border-2 border-slate-200 text-slate-800 p-6 rounded-2xl">
                        <div className="space-y-2 text-sm">
                            <div className="flex justify-between"><span>Subtotal</span><span>{currency}{invoice.subTotal.toFixed(2)}</span></div>
                            
                            {(invoice.cgst > 0 || invoice.sgst > 0) && (
                                <>
                                    <div className="flex justify-between text-slate-600"><span>CGST</span><span>{currency}{invoice.cgst.toFixed(2)}</span></div>
                                    <div className="flex justify-between text-slate-600"><span>SGST</span><span>{currency}{invoice.sgst.toFixed(2)}</span></div>
                                </>
                            )}
                            
                            {invoice.igst > 0 && (
                                <div className="flex justify-between text-slate-600"><span>IGST</span><span>{currency}{invoice.igst.toFixed(2)}</span></div>
                            )}

                            {invoice.roundOff && Math.abs(invoice.roundOff) > 0.001 && (
                                <div className="flex justify-between text-slate-600">
                                    <span>Round Off</span>
                                    <span>{invoice.roundOff > 0 ? `+${currency}${invoice.roundOff.toFixed(2)}` : `-${currency}${Math.abs(invoice.roundOff).toFixed(2)}`}</span>
                                </div>
                            )}
                        </div>
                        <div className="border-t border-slate-200 my-4"></div>
                        <div className="flex justify-between text-xl font-bold text-slate-900">
                            <span>Total</span>
                            <span>{currency}{invoice.grandTotal.toFixed(2)}</span>
                        </div>
                        {invoice.payments && invoice.payments.length > 0 && (
                            <div className="mt-3 pt-3 border-t border-slate-100 space-y-1.5">
                                <div className="flex justify-between text-xs text-emerald-600 font-semibold">
                                    <span>Paid to Date ({invoice.payments.length} receipt{invoice.payments.length > 1 ? 's' : ''}):</span>
                                    <span>- {currency}{invoice.payments.reduce((s, p) => s + (Number(p.amount) || 0), 0).toFixed(2)}</span>
                                </div>
                                {invoice.payments.length > 1 && (
                                    <div className="pl-2 space-y-0.5 text-[11px] text-slate-500 font-mono border-l-2 border-emerald-200">
                                        {invoice.payments.map((p, pIdx) => (
                                            <div key={p.id || pIdx} className="flex justify-between">
                                                <span>• Rec #{pIdx + 1} ({p.date} • {p.mode}{p.referenceNo ? ` • Ref: ${p.referenceNo}` : ''}):</span>
                                                <span className="text-emerald-600 font-medium">- {currency}{Number(p.amount).toFixed(2)}</span>
                                            </div>
                                        ))}
                                    </div>
                                )}
                                <div className="flex justify-between text-sm font-bold text-rose-600 pt-1 border-t border-slate-100">
                                    <span>Balance Due:</span>
                                    <span>{currency}{Math.max(0, invoice.grandTotal - invoice.payments.reduce((s, p) => s + (Number(p.amount) || 0), 0)).toFixed(2)}</span>
                                </div>
                            </div>
                        )}
                    </div>
                </div>
            </div>
            
            {/* Signature Area */}
            <div className="mt-12 flex justify-between items-end pt-8 border-t border-slate-100">
                <div className="text-xs text-slate-400 max-w-sm">
                    <p className="font-semibold text-slate-600 mb-1">Terms & Conditions:</p>
                    <p>{invoice.notes || (documentTitle === 'Quotation' ? 'Valid for 30 days.' : 'Payment due within 15 days.')}</p>
                </div>
                <div className="text-center">
                    {company.details?.signature && <img src={company.details.signature} className="h-12 w-auto mx-auto mb-2 opacity-80" alt="Sign"/>}
                    <p className="font-bold text-slate-900 text-sm">{company.details?.name || 'Company Name'}</p>
                    <p className="text-[10px] text-slate-500 uppercase tracking-widest mt-1">Authorized Signatory</p>
                </div>
            </div>
        </div>
    );
};

const TraditionalInvoiceContent: React.FC<{ invoice: Invoice, company: Company, documentTitle?: string }> = ({ invoice, company, documentTitle = 'Invoice' }) => {
    const selectedBankAccount = (company.bankAccounts || []).find(ba => ba.id === invoice.selectedBankAccountId);
    const currency = 'Rs.';
    const docNumber = invoice.invoiceNumber || (invoice as any).quotationNumber;
    const dateLabel = documentTitle === 'Quotation' ? 'Date' : 'Invoice Date';
    const validUntilLabel = documentTitle === 'Quotation' ? 'Valid Until' : 'Due Date';
    const validUntilValue = documentTitle === 'Quotation' ? ((invoice as any).validUntil || invoice.dueDate) : invoice.dueDate;

    return (
        <div className="bg-white text-black font-serif text-sm leading-normal p-10 max-w-[210mm] mx-auto box-border h-full flex flex-col relative border border-black">
            <div className="text-center border-b border-black pb-4 mb-4">
                <h2 className="text-xl font-bold uppercase tracking-widest mb-2">{documentTitle}</h2>
                <h1 className="text-2xl font-bold">{company.details?.name || 'Company Name'}</h1>
                <p className="text-xs mt-1">{company.details?.address || ''}, {company.details?.city || ''} {company.details?.zip || ''}, {company.details?.state || ''}</p>
                <p className="text-xs">Ph: {company.details?.phone || 'N/A'} | Email: {company.details?.email || 'N/A'}</p>
                {company.details?.gstin && <p className="text-xs font-bold mt-1">GSTIN: {company.details.gstin}</p>}
            </div>

            <div className="flex border-b border-black pb-4 mb-4">
                <div className="flex-1 border-r border-black pr-4">
                    <p className="font-bold text-xs uppercase mb-1">Billed To:</p>
                    <p className="font-bold">{invoice.client?.name || 'Unknown Client'}</p>
                    <p className="text-xs">{invoice.client?.address || ''}</p>
                    <p className="text-xs">{invoice.client?.city || ''}, {invoice.client?.state || ''} {invoice.client?.zip || ''}</p>
                    {invoice.client?.gstin && <p className="text-xs font-bold mt-1">GSTIN: {invoice.client.gstin}</p>}
                </div>
                <div className="flex-1 pl-4">
                    <div className="grid grid-cols-2 gap-2 text-xs">
                        <span className="font-bold">{documentTitle} No:</span>
                        <span>{docNumber}</span>
                        <span className="font-bold">{dateLabel}:</span>
                        <span>{invoice.issueDate}</span>
                        <span className="font-bold">{validUntilLabel}:</span>
                        <span>{validUntilValue}</span>
                    </div>
                </div>
            </div>

            <table className="w-full text-xs border-collapse border border-black mb-4">
                <thead>
                    <tr className="border-b border-black">
                        <th className="border-r border-black p-2 text-left w-10">S.No</th>
                        <th className="border-r border-black p-2 text-left">Description of Goods/Services</th>
                        <th className="border-r border-black p-2 text-center w-20">HSN/SAC</th>
                        <th className="border-r border-black p-2 text-right w-16">Qty</th>
                        <th className="border-r border-black p-2 text-right w-20">Rate</th>
                        <th className="p-2 text-right w-24">Amount</th>
                    </tr>
                </thead>
                <tbody>
                    {invoice.items.map((item, index) => (
                        <tr key={index} className="border-b border-black">
                            <td className="border-r border-black p-2">{index + 1}</td>
                            <td className="border-r border-black p-2 font-bold">{item.name}</td>
                            <td className="border-r border-black p-2 text-center">{item.hsn || '-'}</td>
                            <td className="border-r border-black p-2 text-right">{item.quantity} {item.unit}</td>
                            <td className="border-r border-black p-2 text-right">{item.price.toFixed(2)}</td>
                            <td className="p-2 text-right">{(item.price * item.quantity).toFixed(2)}</td>
                        </tr>
                    ))}
                </tbody>
            </table>

            <div className="flex border border-black mb-4 break-inside-avoid">
                <div className="flex-1 border-r border-black p-4 flex flex-col justify-between">
                    <div>
                        <p className="text-xs font-bold mb-1">Amount in Words:</p>
                        <p className="text-xs italic capitalize">{numberToWords(invoice.grandTotal)}</p>
                    </div>
                    {selectedBankAccount && (
                        <div className="mt-4 text-xs">
                            <p className="font-bold mb-1">Bank Details:</p>
                            <p>Bank: {selectedBankAccount.bankName}</p>
                            <p>A/C No: {selectedBankAccount.accountNumber}</p>
                            <p>IFSC: {selectedBankAccount.ifsc}</p>
                        </div>
                    )}
                </div>
                <div className="w-64 p-0">
                    <div className="flex justify-between p-2 border-b border-black text-xs">
                        <span>Taxable Amount</span>
                        <span>{invoice.subTotal.toFixed(2)}</span>
                    </div>
                    {(invoice.cgst > 0 || invoice.sgst > 0) && (
                        <>
                            <div className="flex justify-between p-2 border-b border-black text-xs">
                                <span>Add: CGST</span>
                                <span>{invoice.cgst.toFixed(2)}</span>
                            </div>
                            <div className="flex justify-between p-2 border-b border-black text-xs">
                                <span>Add: SGST</span>
                                <span>{invoice.sgst.toFixed(2)}</span>
                            </div>
                        </>
                    )}
                    {invoice.igst > 0 && (
                        <div className="flex justify-between p-2 border-b border-black text-xs">
                            <span>Add: IGST</span>
                            <span>{invoice.igst.toFixed(2)}</span>
                        </div>
                    )}
                    {invoice.roundOff && Math.abs(invoice.roundOff) > 0.001 && (
                        <div className="flex justify-between p-2 border-b border-black text-xs">
                            <span>Round Off</span>
                            <span>{invoice.roundOff > 0 ? `+${invoice.roundOff.toFixed(2)}` : `-${Math.abs(invoice.roundOff).toFixed(2)}`}</span>
                        </div>
                    )}
                    <div className="flex justify-between p-2 font-bold text-sm">
                        <span>Total Amount</span>
                        <span>{currency} {invoice.grandTotal.toFixed(2)}</span>
                    </div>
                    {invoice.payments && invoice.payments.length > 0 && (
                        <>
                            {invoice.payments.length > 1 && invoice.payments.map((p, pIdx) => (
                                <div key={p.id || pIdx} className="flex justify-between px-2 py-0.5 border-t border-dashed border-slate-300 text-[10px] text-slate-600 font-mono">
                                    <span>• Rec #{pIdx + 1} ({p.date} • {p.mode})</span>
                                    <span>- {currency} {Number(p.amount).toFixed(2)}</span>
                                </div>
                            ))}
                            <div className="flex justify-between p-2 border-t border-black text-xs text-emerald-700 font-medium">
                                <span>Less: Total Paid ({invoice.payments.length} receipts)</span>
                                <span>- {currency} {invoice.payments.reduce((s, p) => s + (Number(p.amount) || 0), 0).toFixed(2)}</span>
                            </div>
                            <div className="flex justify-between p-2 border-t border-black font-bold text-sm text-red-700">
                                <span>Balance Due</span>
                                <span>{currency} {Math.max(0, invoice.grandTotal - invoice.payments.reduce((s, p) => s + (Number(p.amount) || 0), 0)).toFixed(2)}</span>
                            </div>
                        </>
                    )}
                </div>
            </div>

            <div className="flex justify-between mt-auto pt-4">
                <div className="w-1/2 text-xs">
                    <p className="font-bold mb-1">Terms & Conditions:</p>
                    <p>{invoice.notes || 'E. & O.E.'}</p>
                </div>
                <div className="w-1/2 text-right flex flex-col items-end">
                    <p className="font-bold text-xs mb-8">For {company.details?.name || 'Company Name'}</p>
                    {company.details?.signature && <img src={company.details.signature} className="h-10 w-auto mb-1" alt="Sign"/>}
                    <p className="text-xs border-t border-black pt-1 inline-block">Authorized Signatory</p>
                </div>
            </div>
        </div>
    );
};

const PremiumInvoiceContent: React.FC<{ invoice: Invoice, company: Company, documentTitle?: string }> = ({ invoice, company, documentTitle = 'Invoice' }) => {
    const selectedBankAccount = (company.bankAccounts || []).find(ba => ba.id === invoice.selectedBankAccountId);
    const currency = '₹';
    const docNumber = invoice.invoiceNumber || (invoice as any).quotationNumber;
    const dateLabel = documentTitle === 'Quotation' ? 'Date' : 'Invoice Date';
    const validUntilLabel = documentTitle === 'Quotation' ? 'Valid Until' : 'Due Date';
    const validUntilValue = documentTitle === 'Quotation' ? ((invoice as any).validUntil || invoice.dueDate) : invoice.dueDate;
    
    const brandColor = company.details?.brandColor || '#4F46E5';

    return (
        <div className="bg-white text-slate-800 font-sans text-sm leading-normal max-w-[210mm] mx-auto box-border h-full flex flex-col relative shadow-2xl overflow-hidden">
            {/* Premium Header with Brand Color */}
            <div className="p-12 pb-8 text-white relative" style={{ backgroundColor: brandColor }}>
                <div className="absolute top-0 right-0 w-64 h-64 bg-white opacity-10 rounded-full -translate-y-1/2 translate-x-1/3 blur-2xl"></div>
                <div className="flex justify-between items-start relative z-10">
                    <div className="flex gap-6 items-center">
                        {company.details?.logo ? (
                            <div className="bg-white p-2 rounded-xl shadow-lg">
                                <img src={company.details.logo} alt="Logo" className="h-20 w-20 object-contain" />
                            </div>
                        ) : (
                            <div className="h-20 w-20 bg-white/20 rounded-xl flex items-center justify-center font-bold text-2xl backdrop-blur-sm shadow-inner">{company.details?.name?.substring(0,2) || 'CO'}</div>
                        )}
                        <div>
                            <h1 className="text-3xl font-extrabold tracking-tight">{company.details?.name || 'Company Name'}</h1>
                            <p className="text-white/80 mt-1 text-sm">{company.details?.email} | {company.details?.phone}</p>
                            {company.details?.gstin && <p className="text-white/90 font-medium text-sm mt-1">GSTIN: {company.details.gstin}</p>}
                        </div>
                    </div>
                    <div className="text-right">
                        <h2 className="text-4xl font-black uppercase tracking-widest opacity-90">{documentTitle}</h2>
                        <p className="text-xl font-medium mt-1 opacity-90">#{docNumber}</p>
                    </div>
                </div>
            </div>

            <div className="p-12 flex-grow flex flex-col">
                {/* Details Bar */}
                <div className="flex justify-between items-center bg-slate-50 p-4 rounded-xl mb-8 border border-slate-100">
                    <div>
                        <p className="text-xs text-slate-400 uppercase font-bold tracking-wider">{dateLabel}</p>
                        <p className="font-semibold text-slate-800">{invoice.issueDate}</p>
                    </div>
                    <div className="w-px h-8 bg-slate-200"></div>
                    <div>
                        <p className="text-xs text-slate-400 uppercase font-bold tracking-wider">{validUntilLabel}</p>
                        <p className="font-semibold text-slate-800">{validUntilValue}</p>
                    </div>
                    <div className="w-px h-8 bg-slate-200"></div>
                    <div className="text-right">
                        <p className="text-xs text-slate-400 uppercase font-bold tracking-wider">Amount Due</p>
                        <p className="font-bold text-lg" style={{ color: brandColor }}>{currency}{invoice.grandTotal.toFixed(2)}</p>
                    </div>
                </div>

                {/* Addresses */}
                <div className="flex gap-12 mb-10">
                    <div className="flex-1">
                        <h3 className="text-xs font-bold uppercase tracking-widest mb-3" style={{ color: brandColor }}>Billed To</h3>
                        <p className="font-bold text-lg text-slate-900">{invoice.client?.name || 'Unknown Client'}</p>
                        <div className="text-sm text-slate-600 mt-2 space-y-1">
                            <p>{invoice.client?.address || ''}</p>
                            <p>{invoice.client?.city || ''}, {invoice.client?.state || ''} {invoice.client?.zip || ''}</p>
                            {invoice.client?.gstin && <p className="mt-2 font-medium text-slate-800 text-xs bg-slate-100 inline-block px-2 py-1 rounded">GSTIN: {invoice.client.gstin}</p>}
                        </div>
                    </div>
                    <div className="flex-1">
                        <h3 className="text-xs font-bold uppercase tracking-widest mb-3" style={{ color: brandColor }}>Company Details</h3>
                        <div className="text-sm text-slate-600 space-y-1">
                            <p>{company.details?.address || ''}</p>
                            <p>{company.details?.city || ''}, {company.details?.state || ''} {company.details?.zip || ''}</p>
                        </div>
                    </div>
                </div>

                {/* Items */}
                <div className="mb-8">
                    <table className="w-full text-sm">
                        <thead>
                            <tr className="border-b-2" style={{ borderColor: brandColor }}>
                                <th className="py-3 px-2 text-left font-bold text-slate-800 w-10">#</th>
                                <th className="py-3 px-2 text-left font-bold text-slate-800">Description</th>
                                <th className="py-3 px-2 text-center font-bold text-slate-800 w-24">HSN</th>
                                <th className="py-3 px-2 text-right font-bold text-slate-800 w-20">Qty</th>
                                <th className="py-3 px-2 text-right font-bold text-slate-800 w-24">Price</th>
                                <th className="py-3 px-2 text-right font-bold text-slate-800 w-28">Total</th>
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                            {invoice.items.map((item, index) => (
                                <tr key={index} className="group hover:bg-slate-50 transition-colors">
                                    <td className="py-4 px-2 align-top text-slate-400">{index + 1}</td>
                                    <td className="py-4 px-2 align-top font-medium text-slate-900">{item.name}</td>
                                    <td className="py-4 px-2 align-top text-center text-slate-500">{item.hsn || '-'}</td>
                                    <td className="py-4 px-2 align-top text-right text-slate-600">{item.quantity} <span className="text-[10px] uppercase">{item.unit}</span></td>
                                    <td className="py-4 px-2 align-top text-right text-slate-600">{item.price.toFixed(2)}</td>
                                    <td className="py-4 px-2 align-top text-right font-bold text-slate-900">{(item.price * item.quantity).toFixed(2)}</td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>

                {/* Footer Calculation */}
                <div className="flex gap-12 items-start break-inside-avoid mt-auto">
                    <div className="flex-1 space-y-6">
                        <div>
                            <p className="text-xs font-bold uppercase tracking-wider mb-2" style={{ color: brandColor }}>Amount in Words</p>
                            <p className="text-sm font-medium text-slate-700 capitalize">{numberToWords(invoice.grandTotal)}</p>
                        </div>
                        {selectedBankAccount && (
                            <div className="bg-slate-50 p-4 rounded-xl border border-slate-100">
                                <p className="text-xs font-bold uppercase tracking-wider mb-2" style={{ color: brandColor }}>Payment Details</p>
                                <div className="grid grid-cols-2 gap-2 text-sm">
                                    <span className="text-slate-500">Bank:</span><span className="font-medium text-slate-800">{selectedBankAccount.bankName}</span>
                                    <span className="text-slate-500">A/C No:</span><span className="font-medium text-slate-800">{selectedBankAccount.accountNumber}</span>
                                    <span className="text-slate-500">IFSC:</span><span className="font-medium text-slate-800">{selectedBankAccount.ifsc}</span>
                                </div>
                            </div>
                        )}
                    </div>
                    <div className="w-72 shrink-0">
                        <div className="space-y-3 text-sm p-4">
                            <div className="flex justify-between text-slate-600"><span>Subtotal</span><span>{currency}{invoice.subTotal.toFixed(2)}</span></div>
                            
                            {(invoice.cgst > 0 || invoice.sgst > 0) && (
                                <>
                                    <div className="flex justify-between text-slate-500"><span>CGST</span><span>{currency}{invoice.cgst.toFixed(2)}</span></div>
                                    <div className="flex justify-between text-slate-500"><span>SGST</span><span>{currency}{invoice.sgst.toFixed(2)}</span></div>
                                </>
                            )}
                            
                            {invoice.igst > 0 && (
                                <div className="flex justify-between text-slate-500"><span>IGST</span><span>{currency}{invoice.igst.toFixed(2)}</span></div>
                            )}

                            {invoice.roundOff && Math.abs(invoice.roundOff) > 0.001 && (
                                <div className="flex justify-between text-slate-500">
                                    <span>Round Off</span>
                                    <span>{invoice.roundOff > 0 ? `+${currency}${invoice.roundOff.toFixed(2)}` : `-${currency}${Math.abs(invoice.roundOff).toFixed(2)}`}</span>
                                </div>
                            )}
                        </div>
                        <div className="flex justify-between items-center text-xl font-bold text-white p-4 rounded-xl mt-2 shadow-md" style={{ backgroundColor: brandColor }}>
                            <span>Total</span>
                            <span>{currency}{invoice.grandTotal.toFixed(2)}</span>
                        </div>
                        {invoice.payments && invoice.payments.length > 0 && (
                            <div className="mt-3 p-3 bg-slate-50 rounded-xl border border-slate-200 space-y-1.5">
                                <div className="flex justify-between text-xs text-emerald-600 font-semibold">
                                    <span>Total Paid ({invoice.payments.length} receipt{invoice.payments.length > 1 ? 's' : ''}):</span>
                                    <span>- {currency}{invoice.payments.reduce((s, p) => s + (Number(p.amount) || 0), 0).toFixed(2)}</span>
                                </div>
                                {invoice.payments.length > 1 && (
                                    <div className="pl-2 space-y-0.5 text-[11px] text-slate-500 font-mono border-l-2 border-emerald-200">
                                        {invoice.payments.map((p, pIdx) => (
                                            <div key={p.id || pIdx} className="flex justify-between">
                                                <span>• Rec #{pIdx + 1} ({p.date} • {p.mode}):</span>
                                                <span className="text-emerald-600 font-medium">- {currency}{Number(p.amount).toFixed(2)}</span>
                                            </div>
                                        ))}
                                    </div>
                                )}
                                <div className="flex justify-between text-sm font-bold text-rose-600 pt-1 border-t border-slate-200">
                                    <span>Balance Due:</span>
                                    <span>{currency}{Math.max(0, invoice.grandTotal - invoice.payments.reduce((s, p) => s + (Number(p.amount) || 0), 0)).toFixed(2)}</span>
                                </div>
                            </div>
                        )}
                    </div>
                </div>
                
                {/* Signature Area */}
                <div className="mt-10 flex justify-between items-end pt-6 border-t border-slate-200">
                    <div className="text-xs text-slate-500 max-w-sm">
                        <p className="font-bold text-slate-700 mb-1">Notes:</p>
                        <p>{invoice.notes || 'Thank you for your business.'}</p>
                    </div>
                    <div className="text-center">
                        {company.details?.signature && <img src={company.details.signature} className="h-14 w-auto mx-auto mb-2" alt="Sign"/>}
                        <p className="font-bold text-slate-900 text-sm">{company.details?.name || 'Company Name'}</p>
                        <p className="text-[10px] text-slate-400 uppercase tracking-widest mt-1">Authorized Signatory</p>
                    </div>
                </div>
            </div>
        </div>
    );
};

const TallyInvoiceContent: React.FC<{ invoice: Invoice, company: Company, documentTitle?: string }> = ({ invoice, company, documentTitle = 'Invoice' }) => {
    const selectedBankAccount = (company.bankAccounts || []).find(ba => ba.id === invoice.selectedBankAccountId);
    const docNumber = invoice.invoiceNumber || (invoice as any).quotationNumber;
    const borderCol = 'border-slate-800';

    return (
        <div className="bg-white text-slate-900 font-sans text-xs leading-normal max-w-[210mm] mx-auto box-border h-full flex flex-col p-6 shadow-xl">
            {/* Outer Box Frame */}
            <div className={`border-2 ${borderCol} flex-grow flex flex-col`}>
                {/* Header Title */}
                <div className={`border-b-2 ${borderCol} bg-slate-100 py-1 text-center font-bold text-sm tracking-widest uppercase`}>
                    {documentTitle}
                </div>

                {/* Company & Meta Split */}
                <div className={`flex border-b ${borderCol} min-h-[110px]`}>
                    {/* Left: Company Details */}
                    <div className={`w-1/2 p-3 border-r ${borderCol} flex flex-col justify-between`}>
                        <div>
                            <h2 className="font-bold text-sm text-slate-950">{company.details?.name || 'Company Name'}</h2>
                            <p className="text-slate-600 mt-1">{company.details?.address || ''}</p>
                            <p className="text-slate-600">{company.details?.city || ''} {company.details?.zip ? `- ${company.details.zip}` : ''}, {company.details?.state || ''}</p>
                            <p className="text-slate-600 mt-1">Phone: {company.details?.phone || 'N/A'}</p>
                        </div>
                        {company.details?.gstin && (
                            <p className="font-bold text-slate-950 text-xs mt-2">GSTIN/UIN: {company.details.gstin}</p>
                        )}
                    </div>
                    {/* Right: Invoice Metadata */}
                    <div className="w-1/2 flex flex-col text-[11px]">
                        <div className={`flex border-b ${borderCol} flex-1`}>
                            <div className={`w-1/2 p-2 border-r ${borderCol}`}>
                                <span className="text-slate-500 text-[10px] block">Invoice No.</span>
                                <span className="font-bold text-slate-900">{docNumber}</span>
                            </div>
                            <div className="w-1/2 p-2">
                                <span className="text-slate-500 text-[10px] block">Dated</span>
                                <span className="font-bold text-slate-900">{invoice.issueDate}</span>
                            </div>
                        </div>
                        <div className={`flex border-b ${borderCol} flex-1`}>
                            <div className={`w-1/2 p-2 border-r ${borderCol}`}>
                                <span className="text-slate-500 text-[10px] block">Delivery Note</span>
                                <span className="text-slate-800">N/A</span>
                            </div>
                            <div className="w-1/2 p-2">
                                <span className="text-slate-500 text-[10px] block">Mode/Terms of Payment</span>
                                <span className="text-slate-800">Immediate / Net Bank</span>
                            </div>
                        </div>
                        <div className="flex flex-1">
                            <div className={`w-1/2 p-2 border-r ${borderCol}`}>
                                <span className="text-slate-500 text-[10px] block">Buyer's Order No.</span>
                                <span className="text-slate-800">N/A</span>
                            </div>
                            <div className="w-1/2 p-2">
                                <span className="text-slate-500 text-[10px] block">Dated</span>
                                <span className="text-slate-800">N/A</span>
                            </div>
                        </div>
                    </div>
                </div>

                {/* Buyer & Consignee Split */}
                <div className={`flex border-b ${borderCol} min-h-[90px]`}>
                    <div className={`w-1/2 p-3 border-r ${borderCol}`}>
                        <span className="text-[10px] uppercase font-bold text-slate-500 block mb-1">Buyer (Bill to)</span>
                        <p className="font-bold text-slate-900 text-xs">{invoice.client?.name || 'Unknown Client'}</p>
                        <p className="text-slate-600">{invoice.client?.address || ''}</p>
                        <p className="text-slate-600">{invoice.client?.city || ''}, {invoice.client?.state || ''} {invoice.client?.zip || ''}</p>
                        {invoice.client?.gstin && <p className="font-bold text-slate-900 mt-1">GSTIN/UIN: {invoice.client.gstin}</p>}
                    </div>
                    <div className="w-1/2 p-3">
                        <span className="text-[10px] uppercase font-bold text-slate-500 block mb-1">Consignee (Ship to)</span>
                        {invoice.shippingName ? (
                            <>
                                <p className="font-bold text-slate-900 text-xs">{invoice.shippingName}</p>
                                <p className="text-slate-600">{invoice.shippingAddress}</p>
                                <p className="text-slate-600">{invoice.shippingCity}, {invoice.shippingState} {invoice.shippingZip}</p>
                            </>
                        ) : (
                            <p className="text-slate-400 italic mt-2">Same as Billing Address</p>
                        )}
                    </div>
                </div>

                {/* Main Items Table */}
                <div className="flex-grow flex flex-col">
                    <table className="w-full text-left border-collapse">
                        <thead>
                            <tr className={`border-b ${borderCol} bg-slate-50 text-[11px] font-bold`}>
                                <th className={`p-2 text-center w-12 border-r ${borderCol}`}>Sl No.</th>
                                <th className={`p-2 border-r ${borderCol}`}>Description of Goods</th>
                                <th className={`p-2 text-center w-20 border-r ${borderCol}`}>HSN/SAC</th>
                                <th className={`p-2 text-right w-24 border-r ${borderCol}`}>Quantity</th>
                                <th className={`p-2 text-right w-24 border-r ${borderCol}`}>Rate</th>
                                <th className="p-2 text-right w-28">Amount</th>
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                            {invoice.items.map((item, index) => {
                                const itemTotal = item.price * item.quantity;
                                return (
                                    <tr key={index} className="text-xs">
                                        <td className={`p-2 text-center text-slate-500 border-r ${borderCol}`}>{index + 1}</td>
                                        <td className={`p-2 font-medium border-r ${borderCol}`}>{item.name}</td>
                                        <td className={`p-2 text-center text-slate-600 border-r ${borderCol}`}>{item.hsn || '-'}</td>
                                        <td className={`p-2 text-right border-r ${borderCol}`}>{item.quantity} {item.unit}</td>
                                        <td className={`p-2 text-right border-r ${borderCol}`}>{item.price.toFixed(2)}</td>
                                        <td className="p-2 text-right font-bold">{itemTotal.toFixed(2)}</td>
                                    </tr>
                                );
                            })}
                        </tbody>
                    </table>

                    <div className="flex-grow min-h-[40px]"></div>

                    {/* Table Totals Row */}
                    <div className={`flex border-t border-b ${borderCol} bg-slate-50 font-bold text-xs py-2 px-2`}>
                        <div className="w-12 text-center"></div>
                        <div className="flex-1 pl-2">Total</div>
                        <div className="w-20"></div>
                        <div className="w-24 text-right">{invoice.items.reduce((sum, item) => sum + item.quantity, 0)} pcs</div>
                        <div className="w-24"></div>
                        <div className="w-28 text-right pr-2">₹{invoice.subTotal.toFixed(2)}</div>
                    </div>
                </div>

                {/* Tax Breakdown */}
                <div className={`border-b ${borderCol} p-3`}>
                    <p className="text-[10px] uppercase font-bold text-slate-500 mb-1">Tax Amount (in words):</p>
                    <p className="font-bold text-xs text-slate-900 mb-2">INR {numberToWords(invoice.cgst + invoice.sgst + invoice.igst)}</p>
                    <div className={`border ${borderCol} rounded overflow-hidden text-[11px]`}>
                        <div className={`flex bg-slate-100 font-bold border-b ${borderCol} py-1 px-2`}>
                            <div className="w-2/5">Taxable Value</div>
                            <div className="w-1/5 text-right">CGST Amt</div>
                            <div className="w-1/5 text-right">SGST Amt</div>
                            <div className="w-1/5 text-right">Total Tax</div>
                        </div>
                        <div className="flex py-1 px-2 font-medium">
                            <div className="w-2/5">₹{invoice.subTotal.toFixed(2)}</div>
                            <div className="w-1/5 text-right">₹{invoice.cgst.toFixed(2)}</div>
                            <div className="w-1/5 text-right">₹{invoice.sgst.toFixed(2)}</div>
                            <div className="w-1/5 text-right font-bold">₹{(invoice.cgst + invoice.sgst + invoice.igst).toFixed(2)}</div>
                        </div>
                    </div>
                </div>

                {/* Bank Details & Amount Chargeable */}
                <div className={`flex border-b ${borderCol}`}>
                    <div className={`w-1/2 p-3 border-r ${borderCol}`}>
                        {selectedBankAccount && (
                            <div>
                                <p className="text-[10px] uppercase font-bold text-slate-500 mb-1">Company's Bank Details:</p>
                                <p className="font-bold text-xs text-slate-900">Bank Name: {selectedBankAccount.bankName}</p>
                                <p className="text-slate-700">A/c No.: {selectedBankAccount.accountNumber}</p>
                                <p className="text-slate-700">IFSC Code: {selectedBankAccount.ifsc}</p>
                            </div>
                        )}
                    </div>
                    <div className="w-1/2 p-3 flex flex-col justify-between">
                        <div>
                            <p className="text-[10px] uppercase font-bold text-slate-500">Amount Chargeable (in words):</p>
                            <p className="font-bold text-xs text-slate-900 mt-1">INR {numberToWords(invoice.grandTotal)}</p>
                        </div>
                        {invoice.roundOff && Math.abs(invoice.roundOff) > 0.001 && (
                            <div className="text-right text-xs text-slate-500 mb-1">
                                <span className="mr-2">Round Off:</span>
                                <span className="font-mono">{invoice.roundOff > 0 ? `+₹${invoice.roundOff.toFixed(2)}` : `-₹${Math.abs(invoice.roundOff).toFixed(2)}`}</span>
                            </div>
                        )}
                        <div className="text-right mt-2">
                            <span className="text-[10px] uppercase text-slate-500 mr-2">Grand Total:</span>
                            <span className="text-lg font-black text-slate-900">₹{invoice.grandTotal.toFixed(2)}</span>
                            {invoice.payments && invoice.payments.length > 0 && (
                                <div className="mt-2 pt-2 border-t border-slate-200 text-left space-y-1">
                                    {invoice.payments.length > 1 && invoice.payments.map((p, pIdx) => (
                                        <div key={p.id || pIdx} className="flex justify-between text-[10px] text-slate-600 font-mono">
                                            <span>• Rec #{pIdx + 1} ({p.date} • {p.mode}):</span>
                                            <span>- ₹{Number(p.amount).toFixed(2)}</span>
                                        </div>
                                    ))}
                                    <div className="flex justify-between text-xs text-emerald-700">
                                        <span>Total Paid ({invoice.payments.length} receipts):</span>
                                        <span className="font-semibold">- ₹{invoice.payments.reduce((s, p) => s + (Number(p.amount) || 0), 0).toFixed(2)}</span>
                                    </div>
                                    <div className="flex justify-between text-xs font-bold text-red-600 mt-1 pt-1 border-t border-slate-100">
                                        <span>Balance Due:</span>
                                        <span>₹{Math.max(0, invoice.grandTotal - invoice.payments.reduce((s, p) => s + (Number(p.amount) || 0), 0)).toFixed(2)}</span>
                                    </div>
                                </div>
                            )}
                        </div>
                    </div>
                </div>

                {/* Declaration & Signature */}
                <div className="flex min-h-[90px]">
                    <div className={`w-3/5 p-3 border-r ${borderCol} flex flex-col justify-between`}>
                        <div>
                            <p className="font-bold underline text-[11px] mb-1">Declaration:</p>
                            <p className="text-[10px] text-slate-600 leading-tight">
                                We declare that this invoice shows the actual price of the goods described and that all particulars are true and correct.
                            </p>
                        </div>
                        {invoice.notes && (
                            <p className="text-[10px] text-slate-500 mt-2 italic">Notes: {invoice.notes}</p>
                        )}
                    </div>
                    <div className="w-2/5 p-3 flex flex-col justify-between text-right">
                        <p className="font-bold text-[11px]">for {company.details?.name || 'Company Name'}</p>
                        <div>
                            {company.details?.signature && (
                                <img src={company.details.signature} className="h-10 w-auto ml-auto mb-1" alt="Sign" />
                            )}
                            <p className="text-[10px] text-slate-500 uppercase tracking-wider">Authorized Signatory</p>
                        </div>
                    </div>
                </div>
            </div>
        </div>
    );
};

const CustomInvoiceContent: React.FC<{ invoice: Invoice, company: Company, documentTitle?: string }> = ({ invoice, company, documentTitle = 'Invoice' }) => {
    const selectedBankAccount = (company.bankAccounts || []).find(ba => ba.id === invoice.selectedBankAccountId);
    const docNumber = invoice.invoiceNumber || (invoice as any).quotationNumber;
    const dateLabel = documentTitle === 'Quotation' ? 'Date' : 'Invoice Date';
    const validUntilLabel = documentTitle === 'Quotation' ? 'Valid Until' : 'Due Date';
    const validUntilValue = documentTitle === 'Quotation' ? ((invoice as any).validUntil || invoice.dueDate) : invoice.dueDate;

    const brandColor = company.details?.brandColor || '#4F46E5';
    const showShipping = company.details?.showShipping !== false;
    const showHsn = company.details?.showHsn !== false;
    const showTerms = company.details?.showTerms !== false;
    const showQr = company.details?.showQr === true;
    const logoPosition = company.details?.logoPosition || 'Left';
    const accentStyle = company.details?.accentStyle || 'Line';

    let upiUrl = '';
    if (selectedBankAccount) {
        const payeeName = encodeURIComponent(company.details?.name || 'InvoicePay');
        const upiAddress = `${selectedBankAccount.accountNumber}@${selectedBankAccount.ifsc}.ifsc.npci`;
        const amount = invoice.grandTotal.toFixed(2);
        upiUrl = `upi://pay?pa=${upiAddress}&pn=${payeeName}&am=${amount}&cu=INR`;
    }
    const qrCodeUrl = upiUrl ? `https://api.qrserver.com/v1/create-qr-code/?size=150x150&data=${encodeURIComponent(upiUrl)}` : '';

    return (
        <div 
            className="bg-white text-slate-800 font-sans text-sm leading-normal max-w-[210mm] mx-auto box-border h-full flex flex-col p-10 relative shadow-2xl"
            style={{ 
                borderWidth: accentStyle === 'Frame' ? '3px' : '0px',
                borderColor: brandColor
            }}
        >
            {/* Header */}
            <div 
                className={`flex justify-between items-start pb-6 mb-8 ${logoPosition === 'Right' ? 'flex-row-reverse' : 'flex-row'}`}
                style={{
                    borderBottomWidth: accentStyle === 'Line' ? '2px' : accentStyle === 'Frame' ? '1px' : '0px',
                    borderBottomColor: brandColor
                }}
            >
                <div className="flex gap-4 items-center">
                    {company.details?.logo && (
                        <img src={company.details.logo} alt="Logo" className="h-16 w-auto object-contain rounded-lg shadow-sm" />
                    )}
                    <div>
                        <h1 className="text-2xl font-black text-slate-900 tracking-tight">{company.details?.name || 'Company Name'}</h1>
                        <p className="text-xs text-slate-500 mt-1">{company.details?.address || ''}, {company.details?.city || ''} {company.details?.state || ''}</p>
                        <p className="text-xs text-slate-500">Ph: {company.details?.phone || 'N/A'} | Email: {company.details?.email || 'N/A'}</p>
                        {company.details?.gstin && <p className="text-xs font-bold text-slate-700 mt-1">GSTIN: {company.details.gstin}</p>}
                    </div>
                </div>
                <div className="text-right">
                    <span 
                        className="text-xs font-bold uppercase tracking-wider px-3 py-1 rounded-full text-white inline-block mb-2"
                        style={{ backgroundColor: brandColor }}
                    >
                        {documentTitle}
                    </span>
                    <p className="text-xl font-bold text-slate-900">#{docNumber}</p>
                    <p className="text-xs text-slate-500 mt-1">{dateLabel}: {invoice.issueDate}</p>
                    <p className="text-xs text-slate-500">{validUntilLabel}: {validUntilValue}</p>
                </div>
            </div>

            {/* Bill & Ship Section */}
            <div className="grid grid-cols-2 gap-8 mb-8 bg-slate-50 p-4 rounded-xl border border-slate-100">
                <div>
                    <p className="text-xs font-bold uppercase tracking-wider text-slate-400 mb-1">Billed To:</p>
                    <p className="font-bold text-slate-900 text-sm">{invoice.client?.name || 'Unknown Client'}</p>
                    <p className="text-xs text-slate-600 mt-0.5">{invoice.client?.address || ''}</p>
                    <p className="text-xs text-slate-600">{invoice.client?.city || ''}, {invoice.client?.state || ''} {invoice.client?.zip || ''}</p>
                    {invoice.client?.gstin && <p className="text-xs font-bold text-slate-700 mt-1">GSTIN: {invoice.client.gstin}</p>}
                </div>
                {showShipping && (
                    <div>
                        <p className="text-xs font-bold uppercase tracking-wider text-slate-400 mb-1">Shipped To:</p>
                        {invoice.shippingName ? (
                            <>
                                <p className="font-bold text-slate-900 text-sm">{invoice.shippingName}</p>
                                <p className="text-xs text-slate-600 mt-0.5">{invoice.shippingAddress}</p>
                                <p className="text-xs text-slate-600">{invoice.shippingCity}, {invoice.shippingState} {invoice.shippingZip}</p>
                            </>
                        ) : (
                            <p className="text-xs text-slate-400 italic mt-1">Same as billing address</p>
                        )}
                    </div>
                )}
            </div>

            {/* Items Table */}
            <div className="flex-grow">
                <table className="w-full text-left">
                    <thead>
                        <tr className="border-b-2 text-xs uppercase font-bold text-slate-600" style={{ borderBottomColor: brandColor }}>
                            <th className="py-2 px-2 w-10">#</th>
                            <th className="py-2 px-2">Description</th>
                            {showHsn && <th className="py-2 px-2 text-center w-20">HSN</th>}
                            <th className="py-2 px-2 text-right w-20">Qty</th>
                            <th className="py-2 px-2 text-right w-24">Rate</th>
                            <th className="py-2 px-2 text-right w-28">Amount</th>
                        </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 text-xs">
                        {invoice.items.map((item, index) => (
                            <tr key={index}>
                                <td className="py-3 px-2 text-slate-400">{index + 1}</td>
                                <td className="py-3 px-2 font-medium text-slate-900">{item.name}</td>
                                {showHsn && <td className="py-3 px-2 text-center text-slate-500">{item.hsn || '-'}</td>}
                                <td className="py-3 px-2 text-right">{item.quantity} {item.unit}</td>
                                <td className="py-3 px-2 text-right">₹{item.price.toFixed(2)}</td>
                                <td className="py-3 px-2 text-right font-bold text-slate-900">₹{(item.price * item.quantity).toFixed(2)}</td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            </div>

            {/* Totals & Bank Details */}
            <div className="mt-8 pt-6 border-t border-slate-200 grid grid-cols-2 gap-8 items-start">
                <div>
                    {selectedBankAccount && (
                        <div className="bg-slate-50 p-4 rounded-xl border border-slate-100 mb-4">
                            <p className="text-xs font-bold uppercase tracking-wider text-slate-400 mb-1">Bank Transfer:</p>
                            <p className="text-xs font-semibold text-slate-800">{selectedBankAccount.bankName}</p>
                            <p className="text-xs text-slate-600">A/c: {selectedBankAccount.accountNumber}</p>
                            <p className="text-xs text-slate-600">IFSC: {selectedBankAccount.ifsc}</p>
                        </div>
                    )}
                    {showQr && qrCodeUrl && (
                        <div className="flex items-center gap-3 bg-slate-50 p-3 rounded-xl border border-slate-100 w-fit">
                            <img src={qrCodeUrl} alt="UPI QR" className="w-16 h-16 rounded" />
                            <div>
                                <p className="text-xs font-bold text-slate-800">Scan & Pay</p>
                                <p className="text-[10px] text-slate-500">Pay via any UPI App</p>
                            </div>
                        </div>
                    )}
                </div>

                <div className="space-y-2 text-xs">
                    <div className="flex justify-between text-slate-600">
                        <span>Subtotal:</span>
                        <span>₹{invoice.subTotal.toFixed(2)}</span>
                    </div>
                    {invoice.cgst > 0 && (
                        <div className="flex justify-between text-slate-600">
                            <span>CGST:</span>
                            <span>₹{invoice.cgst.toFixed(2)}</span>
                        </div>
                    )}
                    {invoice.sgst > 0 && (
                        <div className="flex justify-between text-slate-600">
                            <span>SGST:</span>
                            <span>₹{invoice.sgst.toFixed(2)}</span>
                        </div>
                    )}
                    {invoice.igst > 0 && (
                        <div className="flex justify-between text-slate-600">
                            <span>IGST:</span>
                            <span>₹{invoice.igst.toFixed(2)}</span>
                        </div>
                    )}
                    {invoice.roundOff && Math.abs(invoice.roundOff) > 0.001 && (
                        <div className="flex justify-between text-slate-600">
                            <span>Round Off:</span>
                            <span>{invoice.roundOff > 0 ? `+₹${invoice.roundOff.toFixed(2)}` : `-₹${Math.abs(invoice.roundOff).toFixed(2)}`}</span>
                        </div>
                    )}
                    <div 
                        className="flex justify-between text-base font-black pt-3 border-t-2 mt-2"
                        style={{ borderTopColor: brandColor, color: brandColor }}
                    >
                        <span>Grand Total:</span>
                        <span>₹{invoice.grandTotal.toFixed(2)}</span>
                    </div>
                    {invoice.payments && invoice.payments.length > 0 && (
                        <>
                            {invoice.payments.length > 1 && (
                                <div className="space-y-0.5 pt-1 border-t border-slate-100 text-[10px] text-slate-500 font-mono">
                                    {invoice.payments.map((p, pIdx) => (
                                        <div key={p.id || pIdx} className="flex justify-between">
                                            <span>• Rec #{pIdx + 1} ({p.date} • {p.mode}):</span>
                                            <span className="text-emerald-600">- ₹{Number(p.amount).toFixed(2)}</span>
                                        </div>
                                    ))}
                                </div>
                            )}
                            <div className="flex justify-between text-xs font-semibold pt-1 border-t border-slate-100">
                                <span className="text-emerald-600">Total Paid ({invoice.payments.length} receipts):</span>
                                <span className="text-emerald-600 font-mono">- ₹{invoice.payments.reduce((s, p) => s + (Number(p.amount) || 0), 0).toFixed(2)}</span>
                            </div>
                            <div className="flex justify-between text-sm font-black pt-1">
                                <span className="text-rose-600">Balance Due:</span>
                                <span className="text-rose-600 font-mono">₹{Math.max(0, invoice.grandTotal - invoice.payments.reduce((s, p) => s + (Number(p.amount) || 0), 0)).toFixed(2)}</span>
                            </div>
                        </>
                    )}
                </div>
            </div>

            {/* Terms and Signature */}
            <div className="mt-8 flex justify-between items-end pt-6 border-t border-slate-100">
                <div className="text-xs text-slate-500 max-w-sm">
                    {showTerms && (
                        <>
                            <p className="font-bold text-slate-700 mb-1">Terms & Conditions:</p>
                            <p>{invoice.notes || 'Payment is due within 15 days of invoice date.'}</p>
                        </>
                    )}
                </div>
                <div className="text-center">
                    {company.details?.signature && (
                        <img src={company.details.signature} className="h-12 w-auto mx-auto mb-1" alt="Sign" />
                    )}
                    <p className="font-bold text-slate-900 text-xs">{company.details?.name || 'Company Name'}</p>
                    <p className="text-[10px] text-slate-400 uppercase tracking-widest mt-0.5">Authorized Signatory</p>
                </div>
            </div>
        </div>
    );
};

export const InvoiceContent: React.FC<{ invoice: Invoice, company: Company, documentTitle?: string }> = ({ invoice, company, documentTitle = 'Invoice' }) => {
    const template = company.details?.invoiceTemplate || 'modern';
    const isCN = invoice.documentType === 'credit_note';
    const isDN = invoice.documentType === 'debit_note';
    const isDC = invoice.documentType === 'delivery_challan';
    const isPI = invoice.documentType === 'proforma';
    const resolvedTitle = isCN ? 'Credit Note' : isDN ? 'Debit Note' : isDC ? 'Delivery Challan' : isPI ? 'Proforma Invoice' : documentTitle;
    
    if (template === 'traditional' || template === 'classic') {
        return <TraditionalInvoiceContent invoice={invoice} company={company} documentTitle={resolvedTitle} />;
    }
    if (template === 'premium' || template === 'minimal') {
        return <PremiumInvoiceContent invoice={invoice} company={company} documentTitle={resolvedTitle} />;
    }
    if (template === 'tally') {
        return <TallyInvoiceContent invoice={invoice} company={company} documentTitle={resolvedTitle} />;
    }
    if (template === 'custom') {
        return <CustomInvoiceContent invoice={invoice} company={company} documentTitle={resolvedTitle} />;
    }
    
    return <ModernInvoiceContent invoice={invoice} company={company} documentTitle={resolvedTitle} />;
};

export const InvoiceView: React.FC<{ 
  invoice: Invoice; 
  company: Company; 
  onClose: () => void; 
  onStatusChange?: (id: string, status: any) => void; 
  onRecordPaymentClick?: () => void;
  documentTitle?: string;
}> = ({ invoice, company, onClose, onStatusChange, onRecordPaymentClick, documentTitle = 'Invoice' }) => {
  const isCN = invoice.documentType === 'credit_note';
  const isDN = invoice.documentType === 'debit_note';
  const isDC = invoice.documentType === 'delivery_challan';
  const isPI = invoice.documentType === 'proforma';
  const resolvedTitle = isCN ? 'Credit Note' : isDN ? 'Debit Note' : isDC ? 'Delivery Challan' : isPI ? 'Proforma Invoice' : documentTitle;
  const [viewTab, setViewTab] = useState<'invoice' | 'receipts'>('invoice');
  const [isEmailingInvoice, setIsEmailingInvoice] = useState(false);

  const handleSendInvoiceEmail = async () => {
      const clientEmail = invoice.client?.email?.trim();
      if (!clientEmail) {
          toast.error('This client does not have an email address saved. Add their email under Clients first.');
          return;
      }
      setIsEmailingInvoice(true);
      try {
          const summary = getInvoicePaymentSummary(invoice);
          const result = await sendInvoiceEmail({
              to: clientEmail,
              clientName: invoice.client?.name || 'Client',
              companyName: company.details?.name || 'Business',
              companyEmail: company.details?.email,
              documentTitle: resolvedTitle,
              invoiceNumber: num,
              issueDate: invoice.issueDate,
              dueDate: invoice.dueDate,
              grandTotal: invoice.grandTotal,
              balanceDue: summary.balanceDue,
              upiId: company.details?.upiId,
          });
          if (result.ok) {
              toast.success(`${resolvedTitle} emailed to ${clientEmail}!`);
          } else if (result.skipped) {
              toast.info('Email service is not activated yet on the server.');
          } else {
              toast.error(result.error || 'Could not send email.');
          }
      } finally {
          setIsEmailingInvoice(false);
      }
  };

  const handleShareWhatsApp = async () => { 
      const num = invoice.invoiceNumber || (invoice as any).quotationNumber;
      const text = `*${resolvedTitle} from ${company.details?.name || 'Company'}*\n\nHello ${invoice.client?.name || 'Client'},\n\nHere are the details for *${resolvedTitle} ${num}*:\n\n*Total Amount:* Rs. ${invoice.grandTotal.toFixed(2)}\n*Date:* ${invoice.issueDate}\n\nPlease review attached details.\n\nThank you.`; 
      
      // If Web Share API is supported, try to share the PDF file
      if (navigator.share && navigator.canShare) {
          try {
              const { pdf } = await import('@react-pdf/renderer');
              const blob = await pdf(<InvoicePDF invoice={invoice} company={company} documentTitle={resolvedTitle} numberToWords={numberToWords} />).toBlob();
              const file = new File([blob], `${resolvedTitle}-${num}.pdf`, { type: 'application/pdf' });
              
              if (navigator.canShare({ files: [file] })) {
                  await navigator.share({
                      files: [file],
                      title: `${resolvedTitle} ${num}`,
                      text: text,
                  });
                  return; // Successfully shared via native share sheet
              }
          } catch (error) {
              console.error("Error generating or sharing PDF:", error);
              // Fallthrough to wa.me fallback
          }
      }
      
      // Fallback to wa.me if file sharing is not supported or failed
      // We do this synchronously if navigator.share is missing to avoid popup blockers
      window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, '_blank', 'noopener,noreferrer'); 
  };

  const num = invoice.invoiceNumber || (invoice as any).quotationNumber;
  const hasPayments = !!(invoice.payments && invoice.payments.length > 0);

  return (
    <>
      {/* Top Tab Switcher when receipts exist */}
      {hasPayments && (
        <div className="bg-slate-50 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 px-6 py-2.5 flex items-center justify-between gap-3 sticky top-0 z-20 shadow-xs">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setViewTab('invoice')}
              className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 ${
                viewTab === 'invoice'
                  ? 'bg-indigo-600 text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:bg-slate-200/60 dark:hover:bg-slate-800'
              }`}
            >
              <FileText className="w-3.5 h-3.5" />
              <span>{resolvedTitle} Document</span>
            </button>
            <button
              type="button"
              onClick={() => setViewTab('receipts')}
              className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 ${
                viewTab === 'receipts'
                  ? 'bg-emerald-600 text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:bg-slate-200/60 dark:hover:bg-slate-800'
              }`}
            >
              <Receipt className="w-3.5 h-3.5" />
              <span>Payment Receipts ({invoice.payments?.length})</span>
            </button>
          </div>

          <div className="flex items-center gap-2">
            <span className="text-[11px] font-semibold text-slate-500 hidden sm:inline">
              Paid: <strong className="font-mono text-emerald-600">₹{invoice.payments?.reduce((s, p) => s + (Number(p.amount) || 0), 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}</strong>
            </span>
          </div>
        </div>
      )}

      <div className="flex-1 min-h-0 overflow-y-auto bg-slate-100 dark:bg-tertiary-dark p-4 flex flex-col items-center gap-4">
        {viewTab === 'invoice' ? (
          <>
            <div className="w-full max-w-[210mm] bg-white min-h-[297mm] shadow-2xl overflow-x-auto"> 
              <InvoiceContent invoice={invoice} company={company} documentTitle={documentTitle} />
            </div>

            {/* Quick Receipts Preview strip at bottom of invoice */}
            {hasPayments && (
              <div className="w-[210mm] max-w-full text-center py-2">
                <button
                  type="button"
                  onClick={() => setViewTab('receipts')}
                  className="px-4 py-2 bg-emerald-50 hover:bg-emerald-100 dark:bg-emerald-950/40 dark:hover:bg-emerald-900/40 text-emerald-700 dark:text-emerald-300 rounded-xl text-xs font-bold transition-all inline-flex items-center gap-2 shadow-xs"
                >
                  <Receipt className="w-4 h-4" />
                  <span>Click here to view all {invoice.payments?.length} Payment Receipt Vouchers</span>
                </button>
              </div>
            )}
          </>
        ) : (
          /* Full Payment Receipts View */
          <div className="w-[210mm] max-w-full bg-white dark:bg-slate-900 rounded-2xl p-6 border border-slate-200 dark:border-slate-800 shadow-xl space-y-5 animate-fade-in">
            <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-slate-100 dark:border-slate-800">
              <div className="flex items-center gap-3">
                <div className="p-2.5 bg-emerald-100 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400 rounded-2xl shadow-xs">
                  <Receipt className="w-6 h-6" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
                    <span>Payment Receipts for #{invoice.invoiceNumber}</span>
                    <span className="px-2 py-0.5 rounded-full text-xs font-black bg-emerald-100 dark:bg-emerald-900/40 text-emerald-700 dark:text-emerald-300">
                      {invoice.payments?.length} Recorded
                    </span>
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Customer: <strong className="text-slate-800 dark:text-slate-200">{invoice.client?.name || 'Customer'}</strong> • Total Invoice: <strong className="font-mono text-slate-800 dark:text-slate-200">₹{invoice.grandTotal.toLocaleString('en-IN', { minimumFractionDigits: 2 })}</strong>
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => printAllReceiptsSummary(company, invoice, invoice.client)}
                  className="px-3.5 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 shadow-sm active:scale-95"
                  title="Print Official Statement with all receipts itemized"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>Print All Statement</span>
                </button>
                <button
                  type="button"
                  onClick={() => shareAllReceiptsWhatsApp(company, invoice, invoice.client)}
                  className="px-3.5 py-2 bg-emerald-500 hover:bg-emerald-600 text-white rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 shadow-sm active:scale-95"
                  title="Share All Receipts Statement on WhatsApp"
                >
                  <MessageCircle className="w-3.5 h-3.5" />
                  <span>WhatsApp Statement</span>
                </button>
              </div>
            </div>

            {/* Financial Summary Card */}
            <div className="grid grid-cols-3 gap-3 p-4 bg-slate-50 dark:bg-slate-800/40 rounded-xl border border-slate-200/70 dark:border-slate-700/70 text-center">
              <div>
                <div className="text-[10px] text-slate-400 font-bold uppercase tracking-wider">Invoice Total</div>
                <div className="text-sm font-black text-slate-900 dark:text-white font-mono mt-0.5">
                  ₹{invoice.grandTotal.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                </div>
              </div>
              <div>
                <div className="text-[10px] text-emerald-600 dark:text-emerald-400 font-bold uppercase tracking-wider">Total Received</div>
                <div className="text-sm font-black text-emerald-600 dark:text-emerald-400 font-mono mt-0.5">
                  ₹{invoice.payments?.reduce((s, p) => s + (Number(p.amount) || 0), 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                </div>
              </div>
              <div>
                <div className="text-[10px] text-slate-400 font-bold uppercase tracking-wider">Balance Due</div>
                <div className="text-sm font-black font-mono mt-0.5 text-emerald-600">
                  ₹0.00 (Cleared)
                </div>
              </div>
            </div>

            {/* List of Individual Receipts */}
            <div className="space-y-3">
              <div className="text-xs font-black text-slate-400 uppercase tracking-wider">Individual Receipt Vouchers:</div>
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {invoice.payments?.map((p, idx) => {
                  const voucherNo = `REC-${invoice.invoiceNumber}-${(p.id || '').slice(-4).toUpperCase() || (idx + 1).toString().padStart(2, '0')}`;
                  return (
                    <div key={p.id || idx} className="py-3.5 flex flex-wrap items-center justify-between gap-3 hover:bg-slate-50/60 dark:hover:bg-slate-800/40 px-3 rounded-xl transition-all">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 mb-1 flex-wrap">
                          <span className="px-2 py-0.5 rounded text-[10px] font-black uppercase bg-indigo-100 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300">
                            Receipt #{idx + 1}
                          </span>
                          <span className="text-base font-black text-slate-900 dark:text-white font-mono">
                            ₹{Number(p.amount).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                          </span>
                          <span className="px-2 py-0.5 rounded text-[10px] font-extrabold bg-emerald-100 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300">
                            {p.mode}
                          </span>
                          <span className="text-xs font-mono text-slate-400">
                            {voucherNo}
                          </span>
                        </div>
                        <div className="text-xs text-slate-500 flex items-center gap-2 flex-wrap">
                          <span>Date: <strong className="text-slate-700 dark:text-slate-300">{p.date}</strong></span>
                          {p.referenceNo && <span>• Ref/UTR: <strong className="font-mono text-slate-700 dark:text-slate-300">{p.referenceNo}</strong></span>}
                          {p.notes && <span>• Remarks: "{p.notes}"</span>}
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          onClick={() => printPaymentReceipt(company, invoice, p, invoice.client)}
                          className="px-3 py-1.5 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-lg text-slate-700 dark:text-slate-200 text-xs font-bold transition-all flex items-center gap-1.5 shadow-xs"
                          title={`Print Receipt Voucher #${idx + 1}`}
                        >
                          <Printer className="w-3.5 h-3.5 text-slate-500" />
                          <span>Print Voucher</span>
                        </button>
                        <button
                          onClick={() => sharePaymentReceiptWhatsApp(company, invoice, p, invoice.client)}
                          className="px-3 py-1.5 bg-emerald-50 dark:bg-emerald-950/30 hover:bg-emerald-100 dark:hover:bg-emerald-900/40 rounded-lg text-emerald-700 dark:text-emerald-300 text-xs font-bold transition-all flex items-center gap-1.5 shadow-xs"
                          title={`Share Receipt Voucher #${idx + 1} on WhatsApp`}
                        >
                          <MessageCircle className="w-3.5 h-3.5 text-emerald-600" />
                          <span>WhatsApp</span>
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        )}
      </div>
      <div className="p-6 bg-white dark:bg-primary-dark flex flex-wrap justify-between items-center gap-3 rounded-b-lg border-t border-slate-100 dark:border-slate-800 sticky bottom-0 z-10 shadow-[0_-4px_10px_rgba(0,0,0,0.05)]">
        <div className="flex flex-wrap gap-2 items-center">
            {onRecordPaymentClick && documentTitle === 'Invoice' && (
                <Button onClick={onRecordPaymentClick} className="gap-1.5 shadow-xs">
                    <CreditCard className="w-4 h-4" /> Record Payment / Receipts
                </Button>
            )}
            {onStatusChange && (
                <>
                    {documentTitle === 'Invoice' ? (
                        <>
                            {invoice.status !== 'Paid' && <Button variant="secondary" onClick={() => onStatusChange(invoice.id, 'Paid')} className="!text-emerald-600 hover:!bg-emerald-50 border-emerald-200">Mark Paid</Button>}
                            {invoice.status !== 'Unpaid' && <Button variant="secondary" onClick={() => onStatusChange(invoice.id, 'Unpaid')} className="!text-amber-600 hover:!bg-amber-50 border-amber-200">Mark Unpaid</Button>}
                            {invoice.status !== 'Overdue' && <Button variant="secondary" onClick={() => onStatusChange(invoice.id, 'Overdue')} className="!text-rose-600 hover:!bg-rose-50 border-rose-200">Mark Overdue</Button>}
                        </>
                    ) : (
                        <>
                            {invoice.status !== 'Draft' && <Button variant="secondary" onClick={() => onStatusChange(invoice.id, 'Draft')} className="!text-slate-600 hover:!bg-slate-50 border-slate-200">Mark Draft</Button>}
                            {invoice.status !== 'Sent' && <Button variant="secondary" onClick={() => onStatusChange(invoice.id, 'Sent')} className="!text-blue-600 hover:!bg-blue-50 border-blue-200">Mark Sent</Button>}
                            {invoice.status !== 'Accepted' && <Button variant="secondary" onClick={() => onStatusChange(invoice.id, 'Accepted')} className="!text-purple-600 hover:!bg-purple-50 border-purple-200">Mark Accepted</Button>}
                        </>
                    )}
                </>
            )}
        </div>
        <div className="flex gap-3">
            <Button variant="secondary" onClick={onClose}>Close</Button>
            <button onClick={handleSendInvoiceEmail} disabled={isEmailingInvoice} className="px-4 py-2 text-sm font-semibold rounded-xl shadow-sm focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-indigo-500 bg-indigo-600 text-white hover:bg-indigo-700 disabled:opacity-60 flex items-center gap-2 transition-all active:scale-95">
                {isEmailingInvoice ? 'Sending...' : 'Email Client'}
            </button>
            <button onClick={handleShareWhatsApp} className="px-4 py-2 text-sm font-semibold rounded-xl shadow-sm focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-green-500 bg-green-500 text-white hover:bg-green-600 flex items-center gap-2 transition-all active:scale-95"><WhatsAppIcon /> WhatsApp</button>
            
            <PDFDownloadLink 
                document={<InvoicePDF invoice={invoice} company={company} documentTitle={documentTitle} numberToWords={numberToWords} />} 
                fileName={`${documentTitle}-${num}.pdf`}
            >
                {({ loading }) => (
                    <Button disabled={loading}>
                        {loading ? 'Preparing...' : 'Download PDF'}
                    </Button>
                )}
            </PDFDownloadLink>
        </div>
      </div>
    </>
  );
};

// --- Main Invoices Component ---
interface InvoicesProps {
  invoices: Invoice[];
  company: Company;
  setActiveView: (view: string) => void;
  onEdit: (invoiceId: string) => void;
  onDelete: (invoiceId: string) => void;
  onStatusChange: (invoiceId: string, status: Invoice['status']) => void;
  onBulkDelete: (invoiceIds: string[]) => void;
  onBulkStatusChange: (invoiceIds: string[], status: Invoice['status']) => void;
  onAddRecurring: (profile: Omit<RecurringInvoice, 'id'>) => void;
  onUpdateRecurring: (profile: RecurringInvoice) => void;
  onDeleteRecurring: (id: string) => void;
  onIssueCreditNote?: (invoice: Invoice) => void;
  onIssueDebitNote?: (invoice: Invoice) => void;
  onRecordPayment?: (invoiceId: string, payment: InvoicePayment) => void;
  onDeletePayment?: (invoiceId: string, paymentId: string) => void;
  initialFilter?: string;
  initialSearchQuery?: string;
}

const Invoices: React.FC<InvoicesProps> = ({ 
    invoices, company, setActiveView, onEdit, onDelete, onStatusChange,
    onBulkDelete, onBulkStatusChange, onAddRecurring, onUpdateRecurring, onDeleteRecurring,
    onIssueCreditNote, onIssueDebitNote,
    onRecordPayment, onDeletePayment,
    initialFilter, initialSearchQuery
}) => {
  const [activeTab, setActiveTab] = useState<'invoices' | 'recurring'>('invoices');
  const [searchQuery, setSearchQuery] = useState(initialSearchQuery || '');
  const [filterStatus, setFilterStatus] = useState(initialFilter || '');
  const [filterDocType, setFilterDocType] = useState<'all' | 'invoice' | 'credit_note' | 'debit_note' | 'delivery_challan' | 'proforma'>('all');
  const [filterFY, setFilterFY] = useState<string>('all');
  const [selectedInvoice, setSelectedInvoice] = useState<Invoice | null>(null);
  const [paymentModalInvoice, setPaymentModalInvoice] = useState<Invoice | null>(null);
  const [paymentModalTab, setPaymentModalTab] = useState<'record' | 'history'>('record');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [openDropdownId, setOpenDropdownId] = useState<string | null>(null);
  const [invoiceToDelete, setInvoiceToDelete] = useState<string | null>(null);
  const [isBulkDeleteOpen, setIsBulkDeleteOpen] = useState(false);
  const currency = '₹';

  // Discover all Financial Years present in current company invoices
  const availableFYs = useMemo(() => {
    const set = new Set<string>();
    invoices.forEach(inv => {
      if (inv.issueDate) {
        set.add(getFinancialYear(inv.issueDate));
      }
    });
    // Ensure current financial year is always an option
    set.add(getFinancialYear(new Date().toISOString()));
    return Array.from(set).sort().reverse();
  }, [invoices]);

  useEffect(() => {
    if (initialFilter !== undefined) {
      setFilterStatus(initialFilter);
    }
  }, [initialFilter]);

  useEffect(() => {
    if (initialSearchQuery !== undefined) {
      setSearchQuery(initialSearchQuery);
    }
  }, [initialSearchQuery]);

  const filteredInvoices = useMemo(() => {
    let result = [...invoices];
    const lowercasedQuery = searchQuery.toLowerCase();
    if (lowercasedQuery) {
        result = result.filter(invoice => 
            (invoice.invoiceNumber || '').toLowerCase().includes(lowercasedQuery) ||
            (invoice.client?.name || '').toLowerCase().includes(lowercasedQuery)
        );
    }
    if (filterStatus) result = result.filter(invoice => invoice.status === filterStatus);
    if (filterDocType !== 'all') {
        result = result.filter(invoice => (invoice.documentType || 'invoice') === filterDocType);
    }
    if (filterFY !== 'all') {
        result = result.filter(invoice => getFinancialYear(invoice.issueDate) === filterFY);
    }
    return result;
  }, [invoices, searchQuery, filterStatus, filterDocType, filterFY]);

  const handleSelectOne = (id: string) => {
      if (selectedIds.includes(id)) setSelectedIds(selectedIds.filter(sid => sid !== id));
      else setSelectedIds([...selectedIds, id]);
  };

  const handleSelectAll = (e: React.ChangeEvent<HTMLInputElement>) => {
      if (e.target.checked) setSelectedIds(filteredInvoices.map(i => i.id));
      else setSelectedIds([]);
  };

  const getStatusBadge = (status: Invoice['status']) => {
    switch (status) {
        case 'Paid': return 'bg-emerald-100 text-emerald-700 ring-1 ring-emerald-600/20 dark:bg-emerald-900/30 dark:text-emerald-400';
        case 'Partially Paid': return 'bg-blue-100 text-blue-700 ring-1 ring-blue-600/20 dark:bg-blue-900/30 dark:text-blue-400';
        case 'Unpaid': return 'bg-amber-100 text-amber-700 ring-1 ring-amber-600/20 dark:bg-amber-900/30 dark:text-amber-400';
        case 'Overdue': return 'bg-rose-100 text-rose-700 ring-1 ring-rose-600/20 dark:bg-rose-900/30 dark:text-rose-400';
        default: return 'bg-slate-100 text-slate-600';
    }
  };

  const handleExportCSV = () => {
      const data = filteredInvoices.map(inv => ({
          invoiceNumber: inv.invoiceNumber,
          client: inv.client?.name || 'Unknown Client',
          issueDate: inv.issueDate,
          dueDate: inv.dueDate,
          subTotal: inv.subTotal,
          tax: inv.cgst + inv.sgst + inv.igst,
          grandTotal: inv.grandTotal,
          status: inv.status
      }));
      const columns = [
          { key: 'invoiceNumber', label: 'Invoice #' },
          { key: 'client', label: 'Client' },
          { key: 'issueDate', label: 'Date' },
          { key: 'dueDate', label: 'Due Date' },
          { key: 'subTotal', label: 'Subtotal' },
          { key: 'tax', label: 'Tax' },
          { key: 'grandTotal', label: 'Total' },
          { key: 'status', label: 'Status' }
      ];
      downloadCSV(arrayToCSV(data, columns), 'invoices_export.csv');
  };

  const handleExportGSTR1 = () => {
      if (!company) return;
      const csv = generateGSTR1CSV(filteredInvoices, company);
      downloadCSV(csv, `GSTR1_${new Date().toISOString().split('T')[0]}.csv`);
  };

  const handleExportGSTR3B = () => {
      if (!company) return;
      const csv = generateGSTR3BCSV(filteredInvoices, company);
      downloadCSV(csv, `GSTR3B_${new Date().toISOString().split('T')[0]}.csv`);
  };

  return (
    <div className="pb-20">
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center mb-8 gap-4">
        <div>
            <h1 className="text-3xl font-bold text-slate-900 dark:text-light-text tracking-tight">Invoices</h1>
            <p className="text-slate-500 dark:text-slate-400 text-sm mt-1">Manage billing and collections</p>
        </div>
        <div className="flex gap-2.5 w-full sm:w-auto">
             <Button variant="secondary" onClick={handleExportCSV} className="gap-2"><Download className="w-4 h-4" /> Export</Button>
             <div className="relative group">
                 <Button className="gap-2 shadow-xs"><Plus className="w-4 h-4" /> Create Document <ChevronDown className="w-3.5 h-3.5 opacity-70" /></Button>
                 <div className="absolute right-0 mt-2 w-56 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-2xl shadow-xl opacity-0 invisible group-hover:opacity-100 group-hover:visible transition-all z-30 p-1.5 overflow-hidden">
                     <button onClick={() => setActiveView('NewInvoice')} className="w-full text-left px-3.5 py-2.5 text-xs font-semibold rounded-xl hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 flex items-center justify-between transition-colors">
                         <span>Tax Invoice</span>
                         <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-300">INV</span>
                     </button>
                     <button onClick={() => setActiveView('NewCreditNote')} className="w-full text-left px-3.5 py-2.5 text-xs font-semibold rounded-xl hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 flex items-center justify-between transition-colors">
                         <span>Credit Note (CN)</span>
                         <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-300">GST 9B</span>
                     </button>
                     <button onClick={() => setActiveView('NewDebitNote')} className="w-full text-left px-3.5 py-2.5 text-xs font-semibold rounded-xl hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 flex items-center justify-between transition-colors">
                         <span>Debit Note (DN)</span>
                         <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-indigo-100 text-indigo-700 dark:bg-indigo-900/30 dark:text-indigo-300">GST 9B</span>
                     </button>
                 </div>
             </div>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex border-b border-slate-200 dark:border-slate-800 mb-6">
          <button 
            onClick={() => setActiveTab('invoices')}
            className={`px-6 py-3 text-sm font-bold transition-all border-b-2 ${activeTab === 'invoices' ? 'border-accent text-accent' : 'border-transparent text-slate-500 hover:text-slate-700'}`}
          >
              All Invoices & Notes
          </button>
          <button 
            onClick={() => setActiveTab('recurring')}
            className={`px-6 py-3 text-sm font-bold transition-all border-b-2 ${activeTab === 'recurring' ? 'border-accent text-accent' : 'border-transparent text-slate-500 hover:text-slate-700'}`}
          >
              <span className="flex items-center gap-2"><Repeat className="w-4 h-4" /> Recurring</span>
          </button>
      </div>

      {activeTab === 'invoices' && (
        <>
            <div className="mb-6 flex flex-col lg:flex-row gap-4">
                <div className="flex-grow relative">
                    <Input label="" placeholder="Search by number, ref, or client..." value={searchQuery} onChange={e => setSearchQuery(e.target.value)} className="!py-2.5 !pl-10 !rounded-xl"/>
                    <div className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400">
                        <Filter className="w-4 h-4" />
                    </div>
                </div>
                <div className="flex flex-wrap gap-3">
                    <select 
                        value={filterDocType} 
                        onChange={e => setFilterDocType(e.target.value as any)}
                        className="bg-white dark:bg-primary-dark border border-slate-200 dark:border-slate-800 rounded-xl px-4 py-2.5 text-sm font-medium text-slate-600 dark:text-slate-300 focus:ring-2 focus:ring-accent outline-none cursor-pointer"
                    >
                        <option value="all">All Types</option>
                        <option value="invoice">Tax Invoices Only</option>
                        <option value="delivery_challan">Delivery Challans (DC)</option>
                        <option value="proforma">Proforma Invoices (PI)</option>
                        <option value="credit_note">Credit Notes (CN)</option>
                        <option value="debit_note">Debit Notes (DN)</option>
                    </select>
                    {/* Financial Year Filter */}
                    <select 
                        value={filterFY} 
                        onChange={e => setFilterFY(e.target.value)}
                        className="bg-white dark:bg-primary-dark border border-slate-200 dark:border-slate-800 rounded-xl px-4 py-2.5 text-sm font-medium text-slate-600 dark:text-slate-300 focus:ring-2 focus:ring-accent outline-none cursor-pointer"
                        title="Filter invoices by Indian Financial Year"
                    >
                        <option value="all">All Financial Years</option>
                        {availableFYs.map(fy => (
                            <option key={fy} value={fy}>{fy}</option>
                        ))}
                    </select>
                    <select 
                        value={filterStatus} 
                        onChange={e => setFilterStatus(e.target.value)}
                        className="bg-white dark:bg-primary-dark border border-slate-200 dark:border-slate-800 rounded-xl px-4 py-2.5 text-sm font-medium text-slate-600 dark:text-slate-300 focus:ring-2 focus:ring-accent outline-none cursor-pointer"
                    >
                        <option value="">All Status</option>
                        <option value="Paid">Paid</option>
                        <option value="Partially Paid">Partially Paid</option>
                        <option value="Unpaid">Unpaid</option>
                        <option value="Overdue">Overdue</option>
                    </select>
                    <div className="relative group">
                        <Button variant="secondary" className="gap-2">Tax Reports <ChevronDown className="w-4 h-4" /></Button>
                        <div className="absolute right-0 mt-2 w-48 bg-white dark:bg-primary-dark border border-slate-200 dark:border-slate-800 rounded-xl shadow-xl opacity-0 invisible group-hover:opacity-100 group-hover:visible transition-all z-20">
                            <button onClick={handleExportGSTR1} className="w-full text-left px-4 py-3 text-sm hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors first:rounded-t-xl">Export GSTR-1</button>
                            <button onClick={handleExportGSTR3B} className="w-full text-left px-4 py-3 text-sm hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors last:rounded-b-xl">Export GSTR-3B</button>
                        </div>
                    </div>
                </div>
            </div>

            {/* Bulk Actions Bar */}
            {selectedIds.length > 0 && (
                <div className="bg-zinc-900 dark:bg-zinc-800 text-white px-6 py-3 rounded-xl mb-6 flex justify-between items-center shadow-md border border-zinc-700/60 animate-fade-in">
                    <span className="text-sm font-semibold">{selectedIds.length} Invoices Selected</span>
                    <div className="flex gap-3">
                        <button onClick={() => { onBulkStatusChange(selectedIds, 'Paid'); setSelectedIds([]); }} className="bg-white/10 hover:bg-white/20 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors">Mark Paid</button>
                        <button onClick={() => setIsBulkDeleteOpen(true)} className="bg-rose-600/80 hover:bg-rose-600 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors">Delete Selected</button>
                        <button onClick={() => setSelectedIds([])} className="text-xs font-medium text-zinc-300 hover:text-white hover:underline">Clear</button>
                    </div>
                </div>
            )}

            {filteredInvoices.length === 0 ? (
                <div className="flex flex-col items-center justify-center py-20 text-center animate-fade-in">
                    <EmptyStateIllustration />
                    <h3 className="text-xl font-bold text-slate-800 dark:text-white mt-6">No invoices found</h3>
                    <p className="text-slate-500 dark:text-slate-400 mt-2 max-w-sm">Create your first invoice to start getting paid faster. It only takes a minute.</p>
                    <Button className="mt-6" onClick={() => setActiveView('NewInvoice')}>Create First Invoice</Button>
                </div>
            ) : (
                <div className="glass-panel rounded-3xl overflow-hidden">
                    <div className="overflow-x-auto">
                        <table className="w-full min-w-[800px] text-sm text-left text-slate-600 dark:text-slate-400">
                            <thead className="text-xs font-bold text-slate-500 dark:text-slate-400 uppercase bg-slate-50 dark:bg-slate-800/50 border-b border-slate-200 dark:border-slate-800">
                                <tr>
                                    <th className="px-6 py-4 w-10">
                                        <input 
                                            type="checkbox" 
                                            className="rounded border-slate-300 text-accent focus:ring-accent" 
                                            checked={selectedIds.length === filteredInvoices.length && filteredInvoices.length > 0}
                                            onChange={handleSelectAll}
                                        />
                                    </th>
                                    <th className="px-6 py-4">Number</th>
                                    <th className="px-6 py-4">Client</th>
                                    <th className="px-6 py-4">Date</th>
                                    <th className="px-6 py-4 text-right">Amount</th>
                                    <th className="px-6 py-4 text-center">Status</th>
                                    <th className="px-6 py-4 text-right">Actions</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                                {filteredInvoices.map((invoice, idx) => {
                                    const paymentSummary = getInvoicePaymentSummary(invoice);
                                    return (
                                        <tr key={invoice.id} className="group hover:bg-slate-50 dark:hover:bg-slate-800/30 transition-colors cursor-pointer" onClick={() => setSelectedInvoice(invoice)}>
                                            <td className="px-6 py-4" onClick={e => e.stopPropagation()}><input type="checkbox" checked={selectedIds.includes(invoice.id)} onChange={() => handleSelectOne(invoice.id)} className="rounded border-slate-300 text-accent focus:ring-accent" /></td>
                                            <td className="px-6 py-4 font-mono font-medium text-slate-900 dark:text-white">
                                                <div className="flex items-center gap-1.5 flex-wrap">
                                                    {invoice.documentType === 'credit_note' ? (
                                                        <span className="px-1.5 py-0.5 rounded text-[10px] font-black uppercase tracking-wider bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300">
                                                            CN
                                                        </span>
                                                    ) : invoice.documentType === 'debit_note' ? (
                                                        <span className="px-1.5 py-0.5 rounded text-[10px] font-black uppercase tracking-wider bg-indigo-100 text-indigo-800 dark:bg-indigo-900/40 dark:text-indigo-300">
                                                            DN
                                                        </span>
                                                    ) : invoice.documentType === 'delivery_challan' ? (
                                                        <span className="px-1.5 py-0.5 rounded text-[10px] font-black uppercase tracking-wider bg-purple-100 text-purple-800 dark:bg-purple-900/40 dark:text-purple-300">
                                                            CHALLAN
                                                        </span>
                                                    ) : invoice.documentType === 'proforma' ? (
                                                        <span className="px-1.5 py-0.5 rounded text-[10px] font-black uppercase tracking-wider bg-teal-100 text-teal-800 dark:bg-teal-900/40 dark:text-teal-300">
                                                            PROFORMA
                                                        </span>
                                                    ) : null}
                                                    <span>{invoice.invoiceNumber}</span>
                                                </div>
                                                {invoice.originalInvoiceNumber && (
                                                    <div className="text-[10px] text-slate-400 font-sans mt-0.5">
                                                        Ref: {invoice.originalInvoiceNumber}
                                                    </div>
                                                )}
                                            </td>
                                            <td className="px-6 py-4 font-semibold text-slate-800 dark:text-slate-200">{invoice.client?.name || 'Unknown Client'}</td>
                                            <td className="px-6 py-4">{invoice.issueDate}</td>
                                            <td className="px-6 py-4 text-right">
                                                <div className="font-bold text-slate-900 dark:text-white">
                                                    {currency}{invoice.grandTotal.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                                </div>
                                                {paymentSummary.totalPaid > 0 && paymentSummary.balanceDue > 0 && (
                                                    <div className="text-[11px] font-semibold text-rose-500 dark:text-rose-400 mt-0.5">
                                                        Due: {currency}{paymentSummary.balanceDue.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                                    </div>
                                                )}
                                                {(invoice.payments?.length || 0) > 0 && (
                                                    <button
                                                        type="button"
                                                        onClick={(e) => {
                                                            e.stopPropagation();
                                                            setPaymentModalTab('history');
                                                            setPaymentModalInvoice(invoice);
                                                        }}
                                                        className="text-[10px] font-bold text-emerald-600 dark:text-emerald-400 hover:text-emerald-700 dark:hover:text-emerald-300 hover:underline inline-flex items-center gap-1 cursor-pointer mt-0.5 bg-emerald-50 dark:bg-emerald-950/40 hover:bg-emerald-100 dark:hover:bg-emerald-900/40 px-2 py-0.5 rounded-full transition-all"
                                                        title="Click to view all payment receipts"
                                                    >
                                                        <Receipt className="w-3 h-3" />
                                                        <span>{invoice.payments?.length} receipt{invoice.payments?.length === 1 ? '' : 's'}</span>
                                                    </button>
                                                )}
                                            </td>
                                            <td className="px-6 py-4 text-center" onClick={e => e.stopPropagation()}>
                                                <Dropdown
                                                    trigger={
                                                        <button className={`px-3 py-1 rounded-full text-xs font-bold flex items-center gap-1 transition-all hover:ring-2 hover:ring-offset-1 ${getStatusBadge(invoice.status)}`}>
                                                            {invoice.status}
                                                            <ChevronDown className="w-3 h-3 opacity-50" />
                                                        </button>
                                                    }
                                                    isOpen={openDropdownId === invoice.id}
                                                    onOpen={() => setOpenDropdownId(invoice.id)}
                                                    onClose={() => setOpenDropdownId(null)}
                                                >
                                                    <div className="py-1 w-48 flex flex-col">
                                                        <button 
                                                            onClick={() => { 
                                                                setPaymentModalTab(paymentSummary.status === 'Paid' ? 'history' : 'record');
                                                                setPaymentModalInvoice(invoice); 
                                                                setOpenDropdownId(null); 
                                                            }} 
                                                            className="w-full text-left px-4 py-2 text-xs hover:bg-indigo-50 dark:hover:bg-indigo-900/20 text-indigo-600 dark:text-indigo-400 font-bold transition-colors flex items-center gap-1.5 border-b border-slate-100 dark:border-slate-800"
                                                        >
                                                            <CreditCard className="w-3.5 h-3.5" />
                                                            {paymentSummary.status === 'Paid' ? 'View Payment Receipts' : 'Record Payment (Receipt)'}
                                                        </button>
                                                        <button onClick={() => { onStatusChange(invoice.id, 'Paid'); setOpenDropdownId(null); }} className="w-full text-left px-4 py-2 text-xs hover:bg-emerald-50 dark:hover:bg-emerald-900/20 text-emerald-600 font-bold transition-colors">Mark Paid</button>
                                                        <button onClick={() => { onStatusChange(invoice.id, 'Unpaid'); setOpenDropdownId(null); }} className="w-full text-left px-4 py-2 text-xs hover:bg-amber-50 dark:hover:bg-amber-900/20 text-amber-600 font-bold transition-colors">Mark Unpaid</button>
                                                        <button onClick={() => { onStatusChange(invoice.id, 'Overdue'); setOpenDropdownId(null); }} className="w-full text-left px-4 py-2 text-xs hover:bg-rose-50 dark:hover:bg-rose-900/20 text-rose-600 font-bold transition-colors">Mark Overdue</button>
                                                        {invoice.status === 'Overdue' && (
                                                           <button onClick={() => { sendPaymentReminderViaWhatsApp(invoice, invoice.client, company); setOpenDropdownId(null); }} className="w-full text-left px-4 py-2 text-xs hover:bg-emerald-50 dark:hover:bg-emerald-900/20 text-emerald-600 font-bold transition-colors border-t border-slate-100 dark:border-slate-800">WhatsApp Reminder</button>
                                                         )}
                                                        <button 
                                                            onClick={() => {
                                                                if (onIssueCreditNote) onIssueCreditNote(invoice);
                                                                else setActiveView('NewCreditNote');
                                                                setOpenDropdownId(null);
                                                            }} 
                                                            className="w-full text-left px-4 py-2 text-xs hover:bg-amber-50 dark:hover:bg-amber-900/20 text-amber-600 font-bold transition-colors border-t border-slate-100 dark:border-slate-800"
                                                        >
                                                            Issue Credit Note (CN)
                                                        </button>
                                                        <button 
                                                            onClick={() => {
                                                                if (onIssueDebitNote) onIssueDebitNote(invoice);
                                                                else setActiveView('NewDebitNote');
                                                                setOpenDropdownId(null);
                                                            }} 
                                                            className="w-full text-left px-4 py-2 text-xs hover:bg-indigo-50 dark:hover:bg-indigo-900/20 text-indigo-600 font-bold transition-colors"
                                                        >
                                                            Issue Debit Note (DN)
                                                        </button>
                                                    </div>
                                                </Dropdown>
                                            </td>
                                            <td className="px-6 py-4 text-right space-x-1" onClick={e => e.stopPropagation()}>
                                                {(invoice.payments?.length || 0) > 0 && (
                                                    <button
                                                        onClick={() => {
                                                            setPaymentModalTab('history');
                                                            setPaymentModalInvoice(invoice);
                                                        }}
                                                        className="text-emerald-600 dark:text-emerald-400 hover:text-emerald-700 p-2 hover:bg-emerald-50 dark:hover:bg-emerald-900/20 rounded-lg transition-all"
                                                        title={`View & Print Payment Receipts (${invoice.payments?.length})`}
                                                    >
                                                        <Receipt className="w-4 h-4" />
                                                    </button>
                                                )}
                                                <button
                                                    onClick={() => {
                                                        setPaymentModalTab(paymentSummary.status === 'Paid' ? 'history' : 'record');
                                                        setPaymentModalInvoice(invoice);
                                                    }}
                                                    className="text-indigo-600 dark:text-indigo-400 hover:text-indigo-700 p-2 hover:bg-indigo-50 dark:hover:bg-indigo-900/20 rounded-lg transition-all"
                                                    title={paymentSummary.status === 'Paid' ? 'View Payment Receipts' : 'Record Payment / Receipts'}
                                                >
                                                    <CreditCard className="w-4 h-4" />
                                                </button>
                                                <button 
                                                   onClick={() => sendInvoiceViaWhatsApp(invoice, invoice.client, company)} 
                                                   className="text-emerald-500 hover:text-emerald-600 p-2 hover:bg-emerald-50 dark:hover:bg-emerald-900/20 rounded-lg transition-all"
                                                   title="Share via WhatsApp"
                                                 >
                                                   <MessageCircle className="w-4 h-4" />
                                                 </button>
                                                <button onClick={() => onEdit(invoice.id)} className="text-slate-400 hover:text-accent p-2 hover:bg-accent/10 rounded-lg transition-all" title="Edit"><Edit className="w-4 h-4" /></button>
                                                <button onClick={() => { setInvoiceToDelete(invoice.id); }} className="text-slate-400 hover:text-red-500 p-2 hover:bg-red-50 dark:hover:bg-red-900/20 rounded-lg transition-all" title="Delete"><Trash2 className="w-4 h-4" /></button>
                                            </td>
                                        </tr>
                                    );
                                })}
                            </tbody>
                        </table>
                    </div>
                </div>
            )}
        </>
      )}

      {activeTab === 'recurring' && (
          <div className="animate-fade-in">
              <div className="glass-panel p-8 rounded-3xl text-center">
                  <Repeat className="w-16 h-16 mx-auto text-slate-200 mb-4" />
                  <h3 className="text-xl font-bold text-slate-800 dark:text-white">Recurring Invoices</h3>
                  <p className="text-slate-500 mt-2 max-w-md mx-auto">Automate your billing for retainers or subscriptions. We'll generate invoices automatically based on your schedule.</p>
                  <Button className="mt-6" onClick={() => setActiveView('NewInvoice')}>Setup Recurring Profile</Button>
              </div>
              
              {company.recurringInvoices && company.recurringInvoices.length > 0 && (
                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6 mt-8">
                      {company.recurringInvoices.map(profile => (
                          <div key={profile.id} className="glass-panel p-6 rounded-3xl">
                              <div className="flex justify-between items-start mb-4">
                                  <div className="bg-accent/10 p-3 rounded-xl text-accent">
                                      <Calendar className="w-6 h-6" />
                                  </div>
                                  <span className={`px-2 py-1 rounded-lg text-[10px] font-bold uppercase tracking-wider ${profile.status === 'Active' ? 'bg-green-100 text-green-700' : 'bg-slate-100 text-slate-500'}`}>
                                      {profile.status}
                                  </span>
                              </div>
                              <h4 className="font-bold text-slate-900 dark:text-white">{profile.client.name}</h4>
                              <p className="text-xs text-slate-500 mt-1">Frequency: {profile.frequency}</p>
                              <div className="mt-4 pt-4 border-t border-slate-100 dark:border-slate-800 flex justify-between items-center">
                                  <p className="text-lg font-black text-slate-900 dark:text-white">{currency}{profile.items.reduce((sum, i) => sum + (i.price * i.quantity), 0).toLocaleString()}</p>
                                  <div className="flex gap-2">
                                      <button onClick={() => onDeleteRecurring(profile.id)} className="p-2 text-slate-400 hover:text-red-500 hover:bg-red-50 rounded-lg transition-all"><Trash2 className="w-4 h-4" /></button>
                                      {profile.status === 'Active' ? (
                                          <button onClick={() => onUpdateRecurring({...profile, status: 'Paused'})} className="p-2 text-slate-400 hover:text-amber-500 hover:bg-amber-50 rounded-lg transition-all"><Pause className="w-4 h-4" /></button>
                                      ) : (
                                          <button onClick={() => onUpdateRecurring({...profile, status: 'Active'})} className="p-2 text-slate-400 hover:text-green-500 hover:bg-green-50 rounded-lg transition-all"><Play className="w-4 h-4" /></button>
                                      )}
                                  </div>
                              </div>
                          </div>
                      ))}
                  </div>
              )}
          </div>
      )}
      
      <Modal isOpen={!!selectedInvoice} onClose={() => setSelectedInvoice(null)} title={`Invoice #${selectedInvoice?.invoiceNumber}`}>
          {selectedInvoice && (
              <InvoiceView 
                  invoice={invoices.find(i => i.id === selectedInvoice.id) || selectedInvoice} 
                  company={company} 
                  onClose={() => setSelectedInvoice(null)} 
                  onStatusChange={onStatusChange}
                  onRecordPaymentClick={() => {
                      const inv = invoices.find(i => i.id === selectedInvoice.id) || selectedInvoice;
                      const pSummary = getInvoicePaymentSummary(inv);
                      setSelectedInvoice(null);
                      setPaymentModalTab(pSummary.status === 'Paid' ? 'history' : 'record');
                      setPaymentModalInvoice(inv);
                  }}
              />
          )}
      </Modal>

      <RecordPaymentModal 
          isOpen={!!paymentModalInvoice} 
          onClose={() => setPaymentModalInvoice(null)} 
          invoice={invoices.find(i => i.id === paymentModalInvoice?.id) || paymentModalInvoice} 
          company={company} 
          initialTab={paymentModalTab}
          onSavePayment={(invId, payment) => {
              if (onRecordPayment) onRecordPayment(invId, payment);
          }}
          onDeletePayment={(invId, payId) => {
              if (onDeletePayment) onDeletePayment(invId, payId);
          }}
      />

      <Modal isOpen={!!invoiceToDelete} onClose={() => setInvoiceToDelete(null)} title="Delete Invoice">
          <div className="p-6">
            <p className="text-slate-600 dark:text-medium-text mb-6">Are you sure you want to delete this invoice? This action cannot be undone.</p>
            <div className="flex justify-end gap-4">
              <Button variant="secondary" onClick={() => setInvoiceToDelete(null)}>Cancel</Button>
              <Button onClick={() => { if(invoiceToDelete) { onDelete(invoiceToDelete); setInvoiceToDelete(null); } }} className="bg-red-600 hover:bg-red-700 focus:ring-red-500">Confirm Delete</Button>
            </div>
          </div>
      </Modal>

      <Modal isOpen={isBulkDeleteOpen} onClose={() => setIsBulkDeleteOpen(false)} title="Bulk Delete Invoices">
          <div className="p-6">
            <p className="text-slate-600 dark:text-medium-text mb-6">Are you sure you want to delete {selectedIds.length} invoices? This action cannot be undone.</p>
            <div className="flex justify-end gap-4">
              <Button variant="secondary" onClick={() => setIsBulkDeleteOpen(false)}>Cancel</Button>
              <Button onClick={() => { onBulkDelete(selectedIds); setSelectedIds([]); setIsBulkDeleteOpen(false); }} className="bg-red-600 hover:bg-red-700 focus:ring-red-500">Confirm Delete</Button>
            </div>
          </div>
      </Modal>
    </div>
  );
};

export default Invoices;
