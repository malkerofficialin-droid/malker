import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';

export function formatInr(paise: number | null | undefined): string {
  if (paise === null || paise === undefined) return '—';
  const rupees = paise / 100;
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(rupees);
}

export function formatInrPlain(paise: number | null | undefined): string {
  if (paise === null || paise === undefined) return '0.00';
  return (paise / 100).toFixed(2);
}

export function rupeesInputToPaise(input: string | number): number {
  const num = typeof input === 'number' ? input : Number(String(input).trim());
  if (!Number.isFinite(num) || num < 0) return 0;
  return Math.round(num * 100);
}

export function paiseToRupeesInput(paise: number | null | undefined): string {
  if (paise === null || paise === undefined) return '';
  return (paise / 100).toFixed(2);
}

export function todayIsoDate(): string {
  return new Date().toISOString().slice(0, 10);
}

export function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('en-IN', {
    year: 'numeric',
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function downloadCsv(
  filename: string,
  headers: string[],
  rows: Array<Array<string | number | null | undefined>>,
): void {
  const escape = (val: string | number | null | undefined): string => {
    const str = val === null || val === undefined ? '' : String(val);
    if (/[",\n\r]/.test(str)) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };
  const lines = [headers.map(escape).join(','), ...rows.map((r) => r.map(escape).join(','))];
  const blob = new Blob([lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export function downloadTablePdf(
  title: string,
  subtitle: string,
  headers: string[],
  rows: Array<Array<string | number>>,
  filename: string,
): void {
  const doc = new jsPDF({ orientation: headers.length > 6 ? 'landscape' : 'portrait' });
  doc.setFontSize(16);
  doc.setTextColor(15, 23, 42);
  doc.text(title, 14, 18);
  doc.setFontSize(10);
  doc.setTextColor(100, 116, 139);
  doc.text(subtitle, 14, 25);

  autoTable(doc, {
    startY: 31,
    head: [headers],
    body: rows,
    theme: 'grid',
    headStyles: { fillColor: [15, 23, 42], textColor: 255, fontSize: 9 },
    bodyStyles: { fontSize: 8.5, textColor: [30, 41, 59] },
    alternateRowStyles: { fillColor: [248, 250, 252] },
  });

  doc.save(filename);
}

export interface InvoicePdfData {
  sale: {
    invoice_number: string;
    sale_date: string;
    customer_name?: string | null;
    customer_contact?: string | null;
    customer_address?: string | null;
    payment_method: string;
    payment_status: string;
    status: string;
    subtotal_paise: number;
    discount_paise: number;
    tax_rate_bps: number;
    tax_paise: number;
    total_paise: number;
    paid_paise: number;
    cashier_name?: string;
    notes?: string | null;
  };
  items: Array<{
    sku: string;
    product_name: string;
    quantity: number;
    unit_price_paise: number;
    line_total_paise: number;
  }>;
  business: Record<string, string>;
}

export function downloadInvoicePdf(data: InvoicePdfData): void {
  const { sale, items, business } = data;
  const doc = new jsPDF();
  const bizName = business.business_name || 'BizOps Enterprise';

  doc.setFontSize(18);
  doc.setTextColor(15, 23, 42);
  doc.text(bizName, 14, 20);

  doc.setFontSize(9.5);
  doc.setTextColor(71, 85, 105);
  let y = 26;
  if (business.business_address) {
    doc.text(business.business_address, 14, y);
    y += 5;
  }
  const contactParts = [
    business.business_phone ? `Ph: ${business.business_phone}` : '',
    business.business_email ? business.business_email : '',
    business.business_gstin ? `GSTIN: ${business.business_gstin}` : '',
  ].filter(Boolean);
  if (contactParts.length > 0) {
    doc.text(contactParts.join('  |  '), 14, y);
    y += 5;
  }

  doc.setFontSize(14);
  doc.setTextColor(15, 23, 42);
  doc.text('TAX INVOICE', 196, 20, { align: 'right' });
  doc.setFontSize(9.5);
  doc.setTextColor(71, 85, 105);
  doc.text(`Invoice #: ${sale.invoice_number}`, 196, 26, { align: 'right' });
  doc.text(`Date: ${sale.sale_date}`, 196, 31, { align: 'right' });
  doc.text(`Status: ${sale.status.toUpperCase()} (${sale.payment_status.toUpperCase()})`, 196, 36, {
    align: 'right',
  });

  const billY = Math.max(y + 6, 44);
  doc.setDrawColor(226, 232, 240);
  doc.line(14, billY - 3, 196, billY - 3);
  doc.setFontSize(10);
  doc.setTextColor(15, 23, 42);
  doc.text('Bill To:', 14, billY + 3);
  doc.setFontSize(9.5);
  doc.setTextColor(71, 85, 105);
  doc.text(sale.customer_name || 'Walk-in Customer', 14, billY + 8);
  if (sale.customer_contact) doc.text(`Contact: ${sale.customer_contact}`, 14, billY + 13);
  if (sale.customer_address) doc.text(sale.customer_address, 14, billY + 18);

  autoTable(doc, {
    startY: billY + 24,
    head: [['#', 'SKU', 'Item', 'Qty', 'Unit Price (INR)', 'Amount (INR)']],
    body: items.map((item, idx) => [
      idx + 1,
      item.sku,
      item.product_name,
      item.quantity,
      formatInrPlain(item.unit_price_paise),
      formatInrPlain(item.line_total_paise),
    ]),
    theme: 'striped',
    headStyles: { fillColor: [15, 23, 42], textColor: 255, fontSize: 9 },
    bodyStyles: { fontSize: 9 },
    columnStyles: {
      0: { halign: 'center', cellWidth: 10 },
      3: { halign: 'right', cellWidth: 18 },
      4: { halign: 'right', cellWidth: 32 },
      5: { halign: 'right', cellWidth: 32 },
    },
  });

  const finalY = ((doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 120) + 8;
  const labelX = 135;
  const valX = 196;

  doc.setFontSize(9.5);
  doc.setTextColor(71, 85, 105);
  doc.text('Subtotal:', labelX, finalY);
  doc.text(`INR ${formatInrPlain(sale.subtotal_paise)}`, valX, finalY, { align: 'right' });

  let sumY = finalY + 6;
  if (sale.discount_paise > 0) {
    doc.text('Discount:', labelX, sumY);
    doc.text(`- INR ${formatInrPlain(sale.discount_paise)}`, valX, sumY, { align: 'right' });
    sumY += 6;
  }
  if (sale.tax_paise > 0) {
    doc.text(`Tax (${(sale.tax_rate_bps / 100).toFixed(2)}%):`, labelX, sumY);
    doc.text(`INR ${formatInrPlain(sale.tax_paise)}`, valX, sumY, { align: 'right' });
    sumY += 6;
  }

  doc.setFontSize(11);
  doc.setTextColor(15, 23, 42);
  doc.text('Grand Total:', labelX, sumY + 1);
  doc.text(`INR ${formatInrPlain(sale.total_paise)}`, valX, sumY + 1, { align: 'right' });

  doc.setFontSize(9.5);
  doc.setTextColor(71, 85, 105);
  doc.text('Paid:', labelX, sumY + 8);
  doc.text(`INR ${formatInrPlain(sale.paid_paise)}`, valX, sumY + 8, { align: 'right' });

  const due = Math.max(0, sale.total_paise - sale.paid_paise);
  if (due > 0) {
    doc.setTextColor(185, 28, 28);
    doc.text('Balance Due:', labelX, sumY + 14);
    doc.text(`INR ${formatInrPlain(due)}`, valX, sumY + 14, { align: 'right' });
  }

  doc.setTextColor(100, 116, 139);
  doc.setFontSize(8.5);
  doc.text(`Payment Method: ${sale.payment_method.toUpperCase()}`, 14, finalY);
  if (sale.notes) {
    doc.text(`Notes: ${sale.notes}`, 14, finalY + 6);
  }

  doc.save(`${sale.invoice_number}.pdf`);
}
