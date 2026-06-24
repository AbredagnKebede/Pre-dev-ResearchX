import type { InvoiceDto } from '../../types';

export interface InvoiceTableProps {
  invoices: InvoiceDto[];
}

const formatAmount = (invoice: InvoiceDto): string =>
  new Intl.NumberFormat('en', {
    style: 'currency',
    currency: invoice.currency.toUpperCase(),
  }).format(invoice.amount / 100);

export function InvoiceTable({ invoices }: InvoiceTableProps) {
  return (
    <div className="table-shell">
      <table className="data-table">
        <thead>
          <tr>
            <th>Number</th>
            <th>Status</th>
            <th>Amount</th>
            <th>Created</th>
            <th>PDF</th>
          </tr>
        </thead>
        <tbody>
          {invoices.map((invoice) => (
            <tr key={invoice.id}>
              <td>{invoice.number}</td>
              <td>
                <span className={`badge ${invoice.status === 'paid' ? 'badge-ready' : 'badge-warning'}`}>{invoice.status}</span>
              </td>
              <td>{formatAmount(invoice)}</td>
              <td>{new Date(invoice.createdAt).toLocaleDateString()}</td>
              <td>
                {invoice.pdfUrl ? (
                  <a className="form-link" href={invoice.pdfUrl} target="_blank" rel="noreferrer">
                    PDF
                  </a>
                ) : (
                  <span className="status-meta">Unavailable</span>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
