import React, { useRef, useState } from 'react';
import { X, Printer, Download, MessageCircle, FileText, CheckCircle2, AlertTriangle, HelpCircle } from 'lucide-react';
import { Barcode128, SimpleQRCodeSVG } from '../utils/barcodeGenerator';
import { printThermalElement, diagnosePrinterEnvironment, PrintDiagnosticResult } from '../utils/thermalPrinter';
import { printReceiptDirectHardware, detectSpeedXPrinter } from '../utils/directHardwarePrinter';

export interface CashMemoInvoiceData {
  invoiceNumber: string;
  posNo?: string;
  date?: string;
  time?: string;
  createdAt?: string;
  cashierName?: string;
  customerName?: string;
  customerPhone?: string;
  customerId?: string;
  customerAddress?: string;
  items: {
    sNo?: number;
    brandName: string;
    strength?: string;
    dosageForm?: string;
    packType?: string;
    packTaken?: number;
    unitOfPack?: number;
    unitsTaken?: number;
    unitPrice: number;
    total: number;
    batchNumber?: string;
    expiryDate?: string;
  }[];
  paymentMethod?: string;
  subtotal: number;
  salesTax?: number;
  grandTotal: number;
  paidAmount?: number;
  balance?: number;
  notes?: string;
}

interface CashMemoModalProps {
  isOpen: boolean;
  onClose: () => void;
  invoiceData: CashMemoInvoiceData | null;
  settings?: Record<string, string>;
  token?: string | null;
}

export const CashMemoModal: React.FC<CashMemoModalProps> = ({
  isOpen,
  onClose,
  invoiceData,
  settings = {}
}) => {
  const [printFormat, setPrintFormat] = useState<'SPEED_X_80MM' | 'A4_FULL'>('A4_FULL');
  const [printingStatus, setPrintingStatus] = useState<string | null>(null);

  if (!isOpen || !invoiceData) return null;

  const invNo = invoiceData.invoiceNumber || 'NMP-2025-000123';
  const posNo = invoiceData.posNo || 'POS-01';

  let displayDate = invoiceData.date;
  let displayTime = invoiceData.time;

  if (!displayDate && invoiceData.createdAt) {
    const d = new Date(invoiceData.createdAt);
    displayDate = d.toLocaleDateString('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric' }).replace(/\//g, '-');
    displayTime = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: true });
  }

  displayDate ||= new Date().toLocaleDateString('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric' }).replace(/\//g, '-');
  displayTime ||= new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: true });

  const cashier = invoiceData.cashierName || 'Ali Raza';
  const custName = invoiceData.customerName || 'WALK-IN CUSTOMER';
  const custPhone = invoiceData.customerPhone || '-';
  const custId = invoiceData.customerId || '-';
  const custAddress = invoiceData.customerAddress || '-';

  const items = invoiceData.items || [];
  const totalUnits = items.reduce((sum, it) => sum + (Number(it.unitsTaken) || 1), 0);
  const subtotal = Number(invoiceData.subtotal) || 0;
  const salesTax = Number(invoiceData.salesTax) || 0;
  const posFee = (invoiceData as any).posFee !== undefined ? Number((invoiceData as any).posFee) : 2.0;
  const grandTotal = (invoiceData as any).grandTotal !== undefined && (invoiceData as any).grandTotal !== null
    ? Number((invoiceData as any).grandTotal)
    : (subtotal + salesTax + posFee);
  const paidAmount = invoiceData.paidAmount !== undefined ? Number(invoiceData.paidAmount) : grandTotal;
  const balance = invoiceData.balance !== undefined ? Number(invoiceData.balance) : Math.max(0, grandTotal - paidAmount);
  const paymentMethod = invoiceData.paymentMethod || 'Cash';
  const notes = invoiceData.notes || 'Thank you for your purchase.';

  const [diagnosticsOpen, setDiagnosticsOpen] = useState(false);
  const [diagnosticResult, setDiagnosticResult] = useState<PrintDiagnosticResult | null>(null);
  const [printErrorAdvice, setPrintErrorAdvice] = useState<string[] | null>(null);
  const [hardwarePrinterOnline, setHardwarePrinterOnline] = useState<boolean | null>(null);
  const [detectedPrinterName, setDetectedPrinterName] = useState<string>('Speed-X 400UL');
  const [isDirectPrinting, setIsDirectPrinting] = useState<boolean>(false);
  // Guards against printing the same invoice twice in quick succession (e.g. an impatient
  // double-click, or a slow hardware acknowledgement causing the browser fallback to also fire
  // after the direct print already went through).
  const lastPrintedInvoiceRef = useRef<{ invoiceNumber: string; at: number } | null>(null);

  // Auto-detect Speed-X 400UL hardware printer on modal open
  React.useEffect(() => {
    let active = true;
    detectSpeedXPrinter().then(status => {
      if (active) {
        setHardwarePrinterOnline(status.available);
        if (status.printerName) setDetectedPrinterName(status.printerName);
      }
    });
    return () => { active = false; };
  }, []);

  const runDiagnostics = () => {
    const res = diagnosePrinterEnvironment('speedx-400ul-slip-printable', '80mm');
    setDiagnosticResult(res);
    setDiagnosticsOpen(true);
  };

  const handleDirectSpeedXPrint = async () => {
    const now = Date.now();
    if (lastPrintedInvoiceRef.current?.invoiceNumber === invNo && now - lastPrintedInvoiceRef.current.at < 15000) {
      return;
    }
    lastPrintedInvoiceRef.current = { invoiceNumber: invNo, at: now };

    setIsDirectPrinting(true);
    setPrintingStatus(`🖨️ Auto-detected ${detectedPrinterName} - Sending RAW ESC/POS directly...`);
    setPrintErrorAdvice(null);

    try {
      const res = await printReceiptDirectHardware(invoiceData);
      if (res.success) {
        setPrintingStatus(`✅ ${res.message || 'Receipt printed & cut automatically on ' + detectedPrinterName}`);
        setHardwarePrinterOnline(true);
        setTimeout(() => setPrintingStatus(null), 5000);
        return;
      }

      // If local USB spooler daemon is offline, fallback to browser print dialog
      setPrintingStatus('Direct USB spooler offline. Opening browser dialog...');
      const success = printThermalElement('speedx-400ul-slip-printable', '80mm', (_err, advice) => {
        setPrintErrorAdvice(advice);
        setPrintingStatus('Print Dialog Error: See Diagnostics');
      });
      if (success) {
        setTimeout(() => setPrintingStatus(null), 4000);
      }
    } catch {
      printThermalElement('speedx-400ul-slip-printable', '80mm');
    } finally {
      setIsDirectPrinting(false);
    }
  };

  const handleA4Print = () => {
    setPrintFormat('A4_FULL');
    setTimeout(() => {
      window.print();
    }, 150);
  };

  const handleSavePDF = () => {
    window.print();
  };

  const handleWhatsAppShare = () => {
    const phone = custPhone.replace(/[^0-9]/g, '');
    const pharmacyTitle = settings['pharmacy_name'] || 'NAVEED MEDICAL PHARMACY (NMP)';
    const text = `*${pharmacyTitle}*%0AInvoice: %23${invNo}%0ADate: ${displayDate} ${displayTime}%0ATotal Amount: Rs. ${grandTotal.toFixed(2)}%0APaid: Rs. ${paidAmount.toFixed(2)}%0ABalance: Rs. ${balance.toFixed(2)}%0AThank you for your visit!`;
    window.open(`https://wa.me/${phone ? '92' + phone.slice(-10) : ''}?text=${text}`, '_blank');
  };

  return (
    <div className="modal-overlay" onClick={onClose} style={{ zIndex: 1100, backgroundColor: 'rgba(0,0,0,0.65)' }}>
      <div
        className="modal-content"
        style={{
          maxWidth: '850px',
          width: '95%',
          maxHeight: '94vh',
          display: 'flex',
          flexDirection: 'column',
          padding: 0,
          borderRadius: '10px',
          overflow: 'hidden',
          backgroundColor: '#f1f5f9'
        }}
        onClick={e => e.stopPropagation()}
      >
        {/* Top Modal Controls Header */}
        <div
          style={{
            padding: '0.75rem 1.25rem',
            background: '#0f172a',
            color: '#ffffff',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: '8px'
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', fontWeight: 700, fontSize: '1rem' }}>
            <FileText size={18} style={{ color: '#38bdf8' }} />
            <span>NMP Professional Cash Memo / Invoice</span>
          </div>

          <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center', flexWrap: 'wrap' }}>
            {/* Speed-X 400UL Direct Zero-Click Print Button */}
            <button
              onClick={handleDirectSpeedXPrint}
              disabled={isDirectPrinting}
              className="btn btn-sm"
              style={{
                backgroundColor: hardwarePrinterOnline ? '#059669' : '#0284c7',
                color: '#fff',
                border: 'none',
                display: 'flex',
                alignItems: 'center',
                gap: '0.4rem',
                fontWeight: 800,
                padding: '0.45rem 1rem',
                boxShadow: hardwarePrinterOnline ? '0 0 12px rgba(16, 185, 129, 0.4)' : undefined,
                cursor: isDirectPrinting ? 'wait' : 'pointer'
              }}
              title={hardwarePrinterOnline ? `Direct 1-Click Print to ${detectedPrinterName} (Zero Dialogs)` : 'Print receipt (Auto-detects Speed-X 400UL)'}
            >
              <Printer size={16} />
              <span>
                {isDirectPrinting
                  ? 'Printing...'
                  : (hardwarePrinterOnline ? `⚡ Auto-Print (${detectedPrinterName})` : '🖨️ Auto-Print Receipt')}
              </span>
              {hardwarePrinterOnline && (
                <span style={{ backgroundColor: '#10b981', color: '#fff', fontSize: '0.65rem', padding: '1px 5px', borderRadius: '4px', textTransform: 'uppercase', letterSpacing: '0.5px' }}>
                  Ready
                </span>
              )}
            </button>

            {/* Printer Diagnostics & Error Finder Button */}
            <button
              onClick={runDiagnostics}
              className="btn btn-sm"
              style={{ backgroundColor: '#0f766e', color: '#fff', border: 'none', display: 'flex', alignItems: 'center', gap: '0.35rem', fontWeight: 700 }}
              title="Run Printer Error Finder & Settings Diagnostics"
            >
              <HelpCircle size={15} />
              <span>🔍 Printer Diagnostics</span>
            </button>

            {/* A4 Sheet Print Button */}
            <button
              onClick={handleA4Print}
              className="btn btn-sm"
              style={{ backgroundColor: '#475569', color: '#fff', border: 'none', display: 'flex', alignItems: 'center', gap: '0.35rem', fontWeight: 600 }}
              title="Print standard full-page A4 Cash Memo sheet"
            >
              <Printer size={15} />
              <span>📄 Print A4 Sheet</span>
            </button>

            <button
              onClick={handleSavePDF}
              className="btn btn-sm"
              style={{ backgroundColor: '#dc2626', color: '#fff', border: 'none', display: 'flex', alignItems: 'center', gap: '0.35rem', fontWeight: 600 }}
              title="Download invoice as PDF document"
            >
              <Download size={15} />
              <span>Save PDF</span>
            </button>
            <button
              onClick={handleWhatsAppShare}
              className="btn btn-sm"
              style={{ backgroundColor: '#16a34a', color: '#fff', border: 'none', display: 'flex', alignItems: 'center', gap: '0.35rem', fontWeight: 600 }}
              title="Share invoice summary on WhatsApp"
            >
              <MessageCircle size={15} />
              <span>WhatsApp / Share</span>
            </button>
            <button
              onClick={onClose}
              className="btn btn-sm btn-secondary"
              style={{ padding: '0.2rem 0.5rem', marginLeft: '0.5rem', fontWeight: 700 }}
              title="Close Preview"
            >
              <X size={18} />
            </button>
          </div>
        </div>

        {/* Status Notification Banner */}
        {printingStatus && (
          <div style={{ backgroundColor: '#dcfce7', color: '#15803d', padding: '6px 16px', fontSize: '0.8rem', fontWeight: 700, display: 'flex', alignItems: 'center', gap: '6px', borderBottom: '1px solid #86efac' }}>
            <CheckCircle2 size={16} />
            <span>{printingStatus}</span>
          </div>
        )}

        {/* Diagnostics & Error Advice Banner */}
        {printErrorAdvice && (
          <div style={{ backgroundColor: '#fef2f2', color: '#991b1b', padding: '10px 16px', fontSize: '0.8rem', borderBottom: '1px solid #fecaca' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontWeight: 800, marginBottom: '4px' }}>
              <AlertTriangle size={16} />
              <span>Printer Error Finder & Advice:</span>
            </div>
            <ul style={{ margin: '4px 0 0 1.25rem', padding: 0 }}>
              {printErrorAdvice.map((item, idx) => (
                <li key={idx} style={{ marginBottom: '2px' }}>{item}</li>
              ))}
            </ul>
          </div>
        )}

        {/* Interactive Diagnostics Modal Overlay */}
        {diagnosticsOpen && diagnosticResult && (
          <div style={{ backgroundColor: '#f8fafc', borderBottom: '2px solid #0284c7', padding: '12px 18px', fontSize: '0.85rem' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
              <strong style={{ fontSize: '0.95rem', color: '#0f172a', display: 'flex', alignItems: 'center', gap: '6px' }}>
                <CheckCircle2 size={18} color="#16a34a" /> Speed-X 400UL Diagnostics & Live Setup Guide
              </strong>
              <button onClick={() => setDiagnosticsOpen(false)} className="btn btn-xs btn-secondary" style={{ padding: '2px 8px' }}>Close Help</button>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '8px', marginBottom: '8px' }}>
              <div style={{ background: '#fff', padding: '8px', borderRadius: '6px', border: '1px solid #e2e8f0' }}>
                <div style={{ fontSize: '0.75rem', color: '#64748b' }}>1. Print Destination:</div>
                <div style={{ fontWeight: 800, color: '#0284c7' }}>Select "Speed-X 400UL"</div>
              </div>
              <div style={{ background: '#fff', padding: '8px', borderRadius: '6px', border: '1px solid #e2e8f0' }}>
                <div style={{ fontSize: '0.75rem', color: '#64748b' }}>2. Paper Size:</div>
                <div style={{ fontWeight: 800, color: '#0284c7' }}>80mm / Receipt</div>
              </div>
              <div style={{ background: '#fff', padding: '8px', borderRadius: '6px', border: '1px solid #e2e8f0' }}>
                <div style={{ fontSize: '0.75rem', color: '#64748b' }}>3. Margins:</div>
                <div style={{ fontWeight: 800, color: '#0284c7' }}>Set to "None"</div>
              </div>
              <div style={{ background: '#fff', padding: '8px', borderRadius: '6px', border: '1px solid #e2e8f0' }}>
                <div style={{ fontSize: '0.75rem', color: '#64748b' }}>4. Physical Port:</div>
                <div style={{ fontWeight: 800, color: '#16a34a' }}>USB001 (Online)</div>
              </div>
            </div>
          </div>
        )}

        {/* Print Format Mode Selector Sub-header */}
        <div
          style={{
            backgroundColor: '#0284c7',
            color: '#ffffff',
            padding: '6px 16px',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            fontSize: '0.8rem',
            borderBottom: '1px solid #0369a1'
          }}
        >
          <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
            <span style={{ fontWeight: 700 }}>View Format:</span>
            <button
              type="button"
              onClick={() => setPrintFormat('A4_FULL')}
              style={{
                backgroundColor: printFormat === 'A4_FULL' ? '#ffffff' : 'rgba(255,255,255,0.2)',
                color: printFormat === 'A4_FULL' ? '#0284c7' : '#ffffff',
                border: 'none',
                padding: '3px 10px',
                borderRadius: '4px',
                fontWeight: 800,
                cursor: 'pointer',
                fontSize: '0.75rem'
              }}
            >
              📄 Standard Cash Memo (A4 Sheet)
            </button>
            <button
              type="button"
              onClick={() => setPrintFormat('SPEED_X_80MM')}
              style={{
                backgroundColor: printFormat === 'SPEED_X_80MM' ? '#ffffff' : 'rgba(255,255,255,0.2)',
                color: printFormat === 'SPEED_X_80MM' ? '#0284c7' : '#ffffff',
                border: 'none',
                padding: '3px 10px',
                borderRadius: '4px',
                fontWeight: 800,
                cursor: 'pointer',
                fontSize: '0.75rem'
              }}
            >
              🧾 Speed-X 400UL (80mm Thermal Receipt)
            </button>
          </div>
          <span style={{ fontSize: '0.72rem', fontWeight: 700, opacity: 0.95 }}>
            {printFormat === 'SPEED_X_80MM' ? '⚡ Speed-X 400UL Direct Hardware Print Ready' : '📄 NMP Official Cash Memo Invoice Format'}
          </span>
        </div>

        {/* Printable Cash Memo / Thermal Slip Container */}
        <div style={{ flex: 1, overflowY: 'auto', padding: '1.25rem', backgroundColor: '#e2e8f0' }}>
          
          {/* FORMAT 1: SPEED-X 400UL / 80MM THERMAL SLIP */}
          {printFormat === 'SPEED_X_80MM' && (
            <div
              id="speedx-400ul-slip-printable"
              className="printable-receipt"
              style={{
                backgroundColor: '#ffffff',
                color: '#000000',
                width: '76mm',
                maxWidth: '80mm',
                margin: '0 auto',
                padding: '10px 8px',
                fontFamily: "'Arial', 'Helvetica', sans-serif",
                fontSize: '11px',
                boxShadow: '0 4px 15px rgba(0,0,0,0.12)',
                borderRadius: '4px',
                boxSizing: 'border-box'
              }}
            >
              {/* Thermal Header */}
              <div style={{ textAlign: 'center', marginBottom: '8px' }}>
                <img
                  src="/logo.jpeg"
                  alt="NMP Logo"
                  style={{ width: '44px', height: '44px', objectFit: 'contain', borderRadius: '50%', marginBottom: '4px' }}
                />
                <div style={{ fontWeight: 900, fontSize: '13px', textTransform: 'uppercase', letterSpacing: '0.2px' }}>
                  {settings['pharmacy_name'] || 'NAVEED MEDICAL PHARMACY'}
                </div>
                <div style={{ fontSize: '9.5px', fontWeight: 700, color: '#15803d' }}>SINCE 1992</div>
                <div style={{ fontSize: '9px', margin: '2px 0', color: '#111' }}>Shop #31-32, Chowk Chohan Park, Islampura, Lahore</div>
                <div style={{ fontSize: '9px', color: '#111' }}>Ph: {settings['pharmacy_phone'] || '03719228224'}</div>
                <div style={{ fontSize: '8px', color: '#111' }}>License No: {settings['license_number'] || '05-352-0063-143422P'}</div>
                <div style={{ fontWeight: 800, borderTop: '1px dashed #000', borderBottom: '1px dashed #000', padding: '4px 0', margin: '6px 0', fontSize: '11px' }}>
                  OFFICIAL CASH MEMO / SALES INVOICE
                </div>
              </div>

              {/* Metadata */}
              <div style={{ fontSize: '10px', borderBottom: '1px dashed #000', paddingBottom: '6px', marginBottom: '6px', color: '#000' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '2px' }}>
                  <span>Inv #: <strong>{invNo}</strong></span>
                  <span>POS: <strong>{posNo}</strong></span>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '2px' }}>
                  <span>Date: {displayDate}</span>
                  <span>Time: {displayTime}</span>
                </div>
                <div>Cashier: <strong>{cashier}</strong></div>
                <div>Customer: <strong>{custName}</strong></div>
              </div>

              {/* Items Table */}
              <table style={{ width: '100%', fontSize: '10px', borderCollapse: 'collapse', marginBottom: '6px' }}>
                <thead>
                  <tr style={{ borderBottom: '1px dashed #000', textAlign: 'left' }}>
                    <th style={{ paddingBottom: '4px', textAlign: 'left', width: '48%' }}>Item Description</th>
                    <th style={{ paddingBottom: '4px', textAlign: 'center', width: '14%' }}>Qty</th>
                    <th style={{ paddingBottom: '4px', textAlign: 'right', width: '18%' }}>Price</th>
                    <th style={{ paddingBottom: '4px', textAlign: 'right', width: '20%' }}>Total</th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((it, idx) => (
                    <tr key={idx} style={{ borderBottom: '1px dotted #bbb' }}>
                      <td style={{ padding: '3px 0', textAlign: 'left', verticalAlign: 'top' }}>
                        <strong style={{ display: 'block', fontSize: '10px', color: '#000' }}>{it.brandName}</strong>
                        {it.strength && <span style={{ fontSize: '8.5px', color: '#444' }}>{it.strength}</span>}
                        {it.packTaken !== undefined && (
                          <div style={{ fontSize: '8px', color: '#555' }}>
                            ({it.packTaken} Pack{it.packTaken > 1 ? 's' : ''})
                          </div>
                        )}
                        {(it.batchNumber || it.expiryDate) && (
                          <div style={{ fontSize: '8px', color: '#555' }}>
                            Batch: {it.batchNumber || '-'}   Exp: {it.expiryDate || '-'}
                          </div>
                        )}
                      </td>
                      <td style={{ textAlign: 'center', verticalAlign: 'top', padding: '3px 0', fontWeight: 700 }}>
                        {it.unitsTaken || 1}
                      </td>
                      <td style={{ textAlign: 'right', verticalAlign: 'top', padding: '3px 0' }}>
                        {it.unitPrice.toFixed(2)}
                      </td>
                      <td style={{ textAlign: 'right', verticalAlign: 'top', padding: '3px 0', fontWeight: 800 }}>
                        {it.total.toFixed(2)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>

              {/* Totals Section */}
              <div style={{ borderTop: '1px dashed #000', paddingTop: '6px', fontSize: '10.5px' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '2px', color: '#444' }}>
                  <span>Total Line Items: {items.length}</span>
                  <span>Total Units: {totalUnits}</span>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '2px' }}>
                  <span>Sub Total:</span>
                  <span>Rs. {subtotal.toFixed(2)}</span>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '2px' }}>
                  <span>Sales Tax:</span>
                  <span>Rs. {salesTax.toFixed(2)}</span>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '2px' }}>
                  <span>POS Service Fee:</span>
                  <span>Rs. {posFee.toFixed(2)}</span>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontWeight: 900, fontSize: '12px', borderTop: '1px dashed #000', borderBottom: '1px dashed #000', padding: '4px 0', margin: '4px 0' }}>
                  <span>GRAND TOTAL:</span>
                  <span>Rs. {grandTotal.toFixed(2)}</span>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '2px' }}>
                  <span>Amount Paid:</span>
                  <span>Rs. {paidAmount.toFixed(2)}</span>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '2px' }}>
                  <span>Balance Due:</span>
                  <span>Rs. {balance.toFixed(2)}</span>
                </div>
                <div style={{ marginTop: '2px', fontWeight: 700 }}>Payment Method: {paymentMethod}</div>
              </div>

              {/* Clinical Advisory & Store Policy (matches the direct-hardware ESC/POS receipt) */}
              <div style={{ textAlign: 'center', marginTop: '8px', paddingTop: '6px', borderTop: '1px dashed #000', fontSize: '9px' }}>
                <div style={{ fontWeight: 800, fontSize: '9.5px', marginBottom: '2px' }}>CLINICAL ADVISORY &amp; STORAGE</div>
                <div>Store all medicines in a cool, dry place (&lt;30C).</div>
                <div>Keep all medicines out of reach of children.</div>
                <div>Take antibiotics strictly as prescribed by doctor.</div>
              </div>
              <div style={{ textAlign: 'center', marginTop: '6px', paddingTop: '6px', borderTop: '1px dashed #000', fontSize: '9px' }}>
                <div style={{ fontWeight: 800, fontSize: '9.5px', marginBottom: '2px' }}>STORE RETURN POLICY</div>
                <div>Returns accepted within 3 days with this bill.</div>
                <div>Cold-chain / fridge &amp; cut strips NOT returnable.</div>
              </div>

              {/* Barcode & QR Code Section */}
              <div style={{ textAlign: 'center', marginTop: '10px', paddingTop: '6px', borderTop: '1px dashed #000' }}>
                <div style={{ display: 'flex', justifyContent: 'center', marginBottom: '4px' }}>
                  <SimpleQRCodeSVG value={settings['pharmacy_maps_url'] || 'https://maps.app.goo.gl/cUe3jLr2kngNTnt2A'} size={54} />
                </div>
                <div style={{ fontSize: '8.5px', fontWeight: 700 }}>Scan QR for Pharmacy Location 📍</div>
                <div style={{ marginTop: '6px', display: 'flex', justifyContent: 'center' }}>
                  <Barcode128 value={invNo} width={1.2} height={26} fontSize={9} />
                </div>
              </div>

              {/* Footer (matches the direct-hardware ESC/POS receipt) */}
              <div style={{ textAlign: 'center', marginTop: '8px', fontSize: '9.5px', fontWeight: 700 }}>
                <div>Thank You For Choosing NMP!</div>
                <div style={{ marginTop: '2px' }}>*** YOUR HEALTH, OUR PRIORITY ***</div>
                <div style={{ fontSize: '8px', marginTop: '4px', fontWeight: 400 }}>Proprietor: Naveed Ahmed Khan</div>
              </div>
            </div>
          )}

          {/* FORMAT 2: STANDARD FULL SHEET A4 CASH MEMO (MATCHES REFERENCE MOCKUP EXACTLY) */}
          {printFormat === 'A4_FULL' && (
            <div
              id="nmp-cash-memo-printable"
              style={{
                backgroundColor: '#ffffff',
                borderRadius: '6px',
                border: '1px solid #94a3b8',
                padding: '24px 28px',
                color: '#0f172a',
                fontFamily: "'Inter', 'Segoe UI', Arial, sans-serif",
                maxWidth: '780px',
                margin: '0 auto',
                boxShadow: '0 4px 15px rgba(0,0,0,0.08)',
                position: 'relative'
              }}
            >
              {/* 1. NMP BRANDING HEADER */}
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: '132px 1fr 180px',
                  gap: '12px',
                  alignItems: 'center',
                  paddingBottom: '12px',
                  borderBottom: '2px solid #0f172a'
                }}
              >
                {/* Left: Official NMP Circular Logo */}
                <div style={{ textAlign: 'center' }}>
                  <img
                    src="/logo.jpeg"
                    alt="NMP Logo"
                    style={{
                      width: '116px',
                      height: '116px',
                      objectFit: 'contain',
                      borderRadius: '50%',
                      border: '2px solid #cbd5e1'
                    }}
                  />
                </div>

                {/* Center: Title, Address, Phone, Email */}
                <div style={{ textAlign: 'center' }}>
                  <h1
                    style={{
                      margin: 0,
                      fontSize: '1.45rem',
                      fontWeight: 900,
                      color: '#032b56',
                      letterSpacing: '0.2px',
                      textTransform: 'uppercase'
                    }}
                  >
                    {settings['pharmacy_name'] || 'NAVEED MEDICAL PHARMACY (NMP)'}
                  </h1>
                  <div
                    style={{
                      fontSize: '0.88rem',
                      fontWeight: 900,
                      color: '#16a34a',
                      letterSpacing: '1.5px',
                      marginTop: '2px'
                    }}
                  >
                    SINCE 1992
                  </div>
                  <div style={{ fontSize: '0.82rem', color: '#334155', marginTop: '3px', fontWeight: 600 }}>
                    {settings['pharmacy_address'] || 'Shop #31–32, Chowk Chohan Park, Islampura, Lahore – 54000'}
                  </div>
                  <div
                    style={{
                      fontSize: '0.78rem',
                      color: '#0f172a',
                      marginTop: '4px',
                      display: 'flex',
                      justifyContent: 'center',
                      gap: '16px',
                      fontWeight: 600
                    }}
                  >
                    <span>📞 {settings['pharmacy_phone'] || '03719228224'}</span>
                    <span>✉️ naveedmedicalpharmacy@gmail.com</span>
                  </div>
                  <div style={{ fontSize: '0.72rem', color: '#0f172a', marginTop: '2px', fontWeight: 600 }}>
                    License No: {settings['license_number'] || '05-352-0063-143422P'}
                  </div>
                </div>

                {/* Right: Cash Memo Badge & Leaf Tagline */}
                <div
                  style={{
                    textAlign: 'right',
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'flex-end',
                    justifyContent: 'center'
                  }}
                >
                  <div
                    style={{
                      backgroundColor: '#e0f2fe',
                      border: '1px solid #7dd3fc',
                      color: '#0369a1',
                      padding: '5px 12px',
                      borderRadius: '4px',
                      fontWeight: 900,
                      fontSize: '0.88rem',
                      letterSpacing: '0.5px',
                      textAlign: 'center'
                    }}
                  >
                    <div>CASH MEMO</div>
                    <div style={{ fontSize: '0.72rem', fontWeight: 800 }}>INVOICE</div>
                  </div>
                  <div
                    style={{
                      fontSize: '0.72rem',
                      fontStyle: 'italic',
                      color: '#15803d',
                      fontWeight: 700,
                      marginTop: '6px',
                      display: 'flex',
                      alignItems: 'center',
                      gap: '3px'
                    }}
                  >
                    <span>Your Health Our Priority 🍃</span>
                  </div>
                </div>
              </div>

              {/* 2. METADATA TABLE GRID (MATCHES MOCKUP EXACTLY) */}
              <div style={{ marginTop: '12px' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.76rem' }}>
                  <tbody>
                    <tr>
                      <td style={{ border: '1px solid #cbd5e1', padding: '6px 8px', width: '22%', backgroundColor: '#f8fafc' }}>
                        <div style={{ fontWeight: 700, fontSize: '0.68rem', color: '#475569' }}>Invoice No.</div>
                        <div style={{ fontWeight: 900, color: '#0f172a', fontSize: '0.85rem' }}>{invNo}</div>
                        <div style={{ marginTop: '2px' }}>
                          <Barcode128 value={invNo} width={0.75} height={18} showText={false} />
                        </div>
                      </td>
                      <td style={{ border: '1px solid #cbd5e1', padding: '6px 8px', width: '18%', backgroundColor: '#f8fafc', verticalAlign: 'top' }}>
                        <div style={{ fontWeight: 700, fontSize: '0.68rem', color: '#475569' }}>POS No.</div>
                        <div style={{ fontWeight: 800, fontSize: '0.82rem' }}>{posNo}</div>
                      </td>
                      <td style={{ border: '1px solid #cbd5e1', padding: '6px 8px', width: '20%', backgroundColor: '#f8fafc', verticalAlign: 'top' }}>
                        <div style={{ fontWeight: 700, fontSize: '0.68rem', color: '#475569' }}>Date:</div>
                        <div style={{ fontWeight: 800, fontSize: '0.82rem' }}>{displayDate}</div>
                      </td>
                      <td style={{ border: '1px solid #cbd5e1', padding: '6px 8px', width: '18%', backgroundColor: '#f8fafc', verticalAlign: 'top' }}>
                        <div style={{ fontWeight: 700, fontSize: '0.68rem', color: '#475569' }}>Time:</div>
                        <div style={{ fontWeight: 800, fontSize: '0.82rem' }}>{displayTime}</div>
                      </td>
                      <td style={{ border: '1px solid #cbd5e1', padding: '6px 8px', width: '22%', backgroundColor: '#f8fafc', verticalAlign: 'top' }}>
                        <div style={{ fontWeight: 700, fontSize: '0.68rem', color: '#475569' }}>Cashier:</div>
                        <div style={{ fontWeight: 900, color: '#0284c7', fontSize: '0.85rem' }}>{cashier}</div>
                      </td>
                    </tr>
                    <tr>
                      <td style={{ border: '1px solid #cbd5e1', padding: '6px 8px' }}>
                        <div style={{ fontWeight: 700, fontSize: '0.68rem', color: '#475569' }}>Customer:</div>
                        <div style={{ fontWeight: 900, color: '#0f172a' }}>{custName}</div>
                      </td>
                      <td style={{ border: '1px solid #cbd5e1', padding: '6px 8px' }}>
                        <div style={{ fontWeight: 700, fontSize: '0.68rem', color: '#475569' }}>Phone:</div>
                        <div>{custPhone}</div>
                      </td>
                      <td style={{ border: '1px solid #cbd5e1', padding: '6px 8px' }}>
                        <div style={{ fontWeight: 700, fontSize: '0.68rem', color: '#475569' }}>Customer ID:</div>
                        <div>{custId}</div>
                      </td>
                      <td colSpan={2} style={{ border: '1px solid #cbd5e1', padding: '6px 8px' }}>
                        <div style={{ fontWeight: 700, fontSize: '0.68rem', color: '#475569' }}>Address:</div>
                        <div>{custAddress}</div>
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>

              {/* 3. ITEMS TABLE WITH WATERMARK OVERLAY */}
              <div style={{ position: 'relative', marginTop: '12px', minHeight: '220px', overflow: 'hidden' }}>
                {/* Centered Faint Watermark Logo */}
                <div
                  style={{
                    position: 'absolute',
                    inset: 0,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    opacity: 0.1,
                    pointerEvents: 'none',
                    zIndex: 0
                  }}
                >
                  <img src="/logo.jpeg" alt="Watermark" style={{ width: '240px', height: '240px', objectFit: 'contain', borderRadius: '50%' }} />
                </div>

                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.78rem', position: 'relative', zIndex: 1 }}>
                  <thead>
                    <tr style={{ backgroundColor: '#e2e8f0', color: '#0f172a' }}>
                      <th style={{ border: '1px solid #94a3b8', padding: '6px 4px', textAlign: 'center', width: '35px' }}>S.#</th>
                      <th style={{ border: '1px solid #94a3b8', padding: '6px 8px', textAlign: 'left' }}>Item Description</th>
                      <th style={{ border: '1px solid #94a3b8', padding: '6px 4px', textAlign: 'center', width: '75px' }}>Pack Type</th>
                      <th style={{ border: '1px solid #94a3b8', padding: '6px 4px', textAlign: 'center', width: '70px' }}>Pack Taken</th>
                      <th style={{ border: '1px solid #94a3b8', padding: '6px 4px', textAlign: 'center', width: '70px' }}>Unit of Pack</th>
                      <th style={{ border: '1px solid #94a3b8', padding: '6px 4px', textAlign: 'center', width: '70px' }}>Units Taken</th>
                      <th style={{ border: '1px solid #94a3b8', padding: '6px 8px', textAlign: 'right', width: '85px' }}>Unit Price (Rs.)</th>
                      <th style={{ border: '1px solid #94a3b8', padding: '6px 8px', textAlign: 'right', width: '95px' }}>Total (Rs.)</th>
                    </tr>
                  </thead>
                  <tbody>
                    {items.map((it, idx) => (
                      <tr key={idx} style={{ backgroundColor: idx % 2 === 0 ? 'rgba(255,255,255,0.85)' : 'rgba(248,250,252,0.85)' }}>
                        <td style={{ border: '1px solid #cbd5e1', padding: '6px 4px', textAlign: 'center' }}>{idx + 1}</td>
                        <td style={{ border: '1px solid #cbd5e1', padding: '6px 8px', fontWeight: 700, color: '#0f172a' }}>
                          {it.brandName}
                          {it.strength && <span style={{ fontWeight: 400, color: '#475569', fontSize: '0.72rem', marginLeft: '4px' }}>({it.strength})</span>}
                        </td>
                        <td style={{ border: '1px solid #cbd5e1', padding: '6px 4px', textAlign: 'center' }}>{it.packType || 'Strip'}</td>
                        <td style={{ border: '1px solid #cbd5e1', padding: '6px 4px', textAlign: 'center' }}>{it.packTaken !== undefined ? it.packTaken : 1}</td>
                        <td style={{ border: '1px solid #cbd5e1', padding: '6px 4px', textAlign: 'center' }}>{it.unitOfPack || 10}</td>
                        <td style={{ border: '1px solid #cbd5e1', padding: '6px 4px', textAlign: 'center', fontWeight: 700 }}>{it.unitsTaken || 1}</td>
                        <td style={{ border: '1px solid #cbd5e1', padding: '6px 8px', textAlign: 'right' }}>{it.unitPrice.toFixed(2)}</td>
                        <td style={{ border: '1px solid #cbd5e1', padding: '6px 8px', textAlign: 'right', fontWeight: 800 }}>{it.total.toFixed(2)}</td>
                      </tr>
                    ))}
                    {/* Empty placeholder rows to maintain nice table height */}
                    {Array.from({ length: Math.max(0, 4 - items.length) }).map((_, i) => (
                      <tr key={`empty-${i}`}>
                        <td style={{ border: '1px solid #cbd5e1', padding: '10px 4px' }}>&nbsp;</td>
                        <td style={{ border: '1px solid #cbd5e1', padding: '10px 8px' }}>&nbsp;</td>
                        <td style={{ border: '1px solid #cbd5e1', padding: '10px 4px' }}>&nbsp;</td>
                        <td style={{ border: '1px solid #cbd5e1', padding: '10px 4px' }}>&nbsp;</td>
                        <td style={{ border: '1px solid #cbd5e1', padding: '10px 4px' }}>&nbsp;</td>
                        <td style={{ border: '1px solid #cbd5e1', padding: '10px 4px' }}>&nbsp;</td>
                        <td style={{ border: '1px solid #cbd5e1', padding: '10px 8px' }}>&nbsp;</td>
                        <td style={{ border: '1px solid #cbd5e1', padding: '10px 8px' }}>&nbsp;</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* 4. PAYMENT & TOTALS FOOTER GRID */}
              <div style={{ marginTop: '12px', display: 'grid', gridTemplateColumns: '1fr 240px', gap: '16px', alignItems: 'flex-start' }}>
                <div style={{ fontSize: '0.76rem', lineHeight: 1.5 }}>
                  <div><strong>Payment Method:</strong> {paymentMethod}</div>
                  <div><strong>Amount Received:</strong> Rs. {paidAmount.toFixed(2)}</div>
                  <div><strong>Balance:</strong> Rs. {balance.toFixed(2)}</div>
                  <div style={{ marginTop: '6px', fontStyle: 'italic', color: '#475569' }}>Notes: {notes}</div>
                </div>

                <div style={{ border: '1px solid #cbd5e1', borderRadius: '4px', fontSize: '0.8rem', overflow: 'hidden' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', padding: '6px 12px', borderBottom: '1px solid #cbd5e1' }}>
                    <span style={{ fontWeight: 600 }}>Sub Total (Rs.)</span>
                    <span style={{ fontWeight: 800 }}>{subtotal.toFixed(2)}</span>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', padding: '6px 12px', borderBottom: '1px solid #cbd5e1' }}>
                    <span style={{ fontWeight: 600 }}>Sales Tax (Rs.)</span>
                    <span style={{ fontWeight: 800 }}>{salesTax.toFixed(2)}</span>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', padding: '8px 12px', backgroundColor: '#dcfce7', color: '#14532d', fontWeight: 900, fontSize: '0.92rem' }}>
                    <span>Grand Total (Rs.)</span>
                    <span>{grandTotal.toFixed(2)}</span>
                  </div>
                </div>
              </div>

              {/* 5. BARCODES & SIGNATURES FOOTER */}
              <div style={{ marginTop: '16px', borderTop: '1px solid #cbd5e1', paddingTop: '12px', display: 'grid', gridTemplateColumns: '160px 140px 1fr', gap: '12px', alignItems: 'flex-end' }}>
                <div style={{ textAlign: 'center' }}>
                  <div style={{ fontSize: '0.68rem', fontWeight: 700, color: '#475569', marginBottom: '2px' }}>Invoice Barcode</div>
                  <Barcode128 value={invNo} width={0.95} height={32} showText={true} fontSize={8} />
                </div>
                <div style={{ textAlign: 'center' }}>
                  <div style={{ fontSize: '0.68rem', fontWeight: 700, color: '#475569', marginBottom: '2px' }}>Pharmacy Location 📍</div>
                  <SimpleQRCodeSVG value={settings['pharmacy_maps_url'] || 'https://maps.app.goo.gl/cUe3jLr2kngNTnt2A'} size={50} />
                </div>
                <div style={{ textAlign: 'right', display: 'flex', flexDirection: 'column', justifyContent: 'space-between', height: '100%' }}>
                  <div style={{ fontSize: '0.74rem', fontWeight: 900, color: '#0f172a' }}>
                    PROPRIETOR
                    <div style={{ fontSize: '0.8rem', color: '#032b56', fontWeight: 900 }}>NAVEED AHMED KHAN</div>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '18px', fontSize: '0.65rem', fontWeight: 700, color: '#334155', marginTop: '12px' }}>
                    <div style={{ textAlign: 'center' }}>
                      <div style={{ borderBottom: '1px solid #0f172a', width: '120px', marginBottom: '3px' }}>&nbsp;</div>
                      <div>CHIEF OF PHARMACY</div>
                      <div style={{ fontWeight: 800 }}>ABDUL WAJID KHAN</div>
                    </div>
                    <div style={{ textAlign: 'center' }}>
                      <div style={{ borderBottom: '1px solid #0f172a', width: '110px', marginBottom: '3px' }}>&nbsp;</div>
                      <div>DOC</div>
                      <div style={{ fontWeight: 800 }}>ABDUL WARIS KHAN</div>
                    </div>
                    <div style={{ textAlign: 'center' }}>
                      <div style={{ borderBottom: '1px solid #0f172a', width: '120px', marginBottom: '3px' }}>&nbsp;</div>
                      <div>CHECKED BY</div>
                      <div>Sig: _____</div>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
