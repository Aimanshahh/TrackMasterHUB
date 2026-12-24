import { useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';

import AdjustmentDrawer from '../../components/billing/AdjustmentDrawer.jsx';
import PaymentDrawer from '../../components/billing/PaymentDrawer.jsx';
import MergeCustomerDrawer from '../../components/customers/MergeCustomerDrawer.jsx';
import AmcPaymentDrawer from '../../components/billing/AmcPaymentDrawer.jsx';
import MultiVehicleInvoiceDrawer from '../../components/billing/MultiVehicleInvoiceDrawer.jsx';
import CustomerAccountView from '../../components/customers/CustomerAccountView.jsx';
import { useDocumentTitle } from '../../hooks/useDocumentTitle.js';
import { useManagerCustomer } from '../../hooks/useManager.js';
import { updateCustomer, deleteCustomerRecord, deleteInvoiceRecord, issueInvoiceRecord, recordInvoicePayment, recordAmcPayment, recordCustomerPayment, createConsolidatedInvoiceRecord } from '../../lib/api.js';
import { formatMoney } from '../../lib/format.js';

export default function ManagerCustomerDetailPage() {
  const { customerId } = useParams();
  const navigate = useNavigate();
  const profile = useManagerCustomer(customerId);
  const [payingInvoice, setPayingInvoice] = useState(null);
  const [amcPaymentOpen, setAmcPaymentOpen] = useState(false);
  const [multiOpen, setMultiOpen] = useState(false);
  const [adjusting, setAdjusting] = useState(null);
  const [busyId, setBusyId] = useState(null);
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState(null);
  const [mergeOpen, setMergeOpen] = useState(false);

  const customer = profile.data?.customer;
  useDocumentTitle(customer?.name ? `${customer.name} · Account` : 'Customer account');

  async function issue(invoice) {
    setBusyId(invoice.id);
    setError(null);
    setNotice(null);
    try {
      const payload = await issueInvoiceRecord(invoice.id);
      await profile.refresh();
      setNotice(`Invoice ${payload.data.invoice.reference} issued. Payments can now be recorded against it.`);
    } catch (error_) {
      setError(error_.message || 'The invoice could not be issued.');
    } finally {
      setBusyId(null);
    }
  }

  async function removeCustomer() {
    if (!window.confirm(`Delete ${profile.data.customer?.name ?? 'this customer'}? Their requests and history are removed too. Customers with invoices cannot be deleted. This cannot be undone.`)) return;
    try {
      await deleteCustomerRecord(customerId);
      navigate('/manager/customers');
    } catch (deleteError) {
      window.alert(deleteError.message || 'The customer could not be deleted.');
    }
  }

  async function removeInvoice(invoice) {
    const paid = invoice.paidAmount > 0 ? ` It has ${formatMoney(invoice.paidAmount)} of payments recorded, and those are removed with it.` : '';
    if (!window.confirm(`Delete invoice ${invoice.reference}?${paid} This cannot be undone.`)) return;
    setBusyId(invoice.id);
    setError(null);
    setNotice(null);
    try {
      await deleteInvoiceRecord(invoice.id);
      await profile.refresh();
      setNotice(`Invoice ${invoice.reference} deleted.`);
    } catch (error_) {
      setError(error_.message || 'The invoice could not be deleted.');
    } finally {
      setBusyId(null);
    }
  }

  async function recordPayment(id, input) {
    const payload = await recordInvoicePayment(id, input);
    await profile.refresh();
    setNotice(
      payload.data.invoice.balance > 0
        ? `Payment recorded. ${formatMoney(payload.data.invoice.balance)} still outstanding on ${payload.data.invoice.reference}.`
        : `Payment recorded. ${payload.data.invoice.reference} is settled in full.`,
    );
  }

  async function adjustmentDone(adjustment, kind) {
    await profile.refresh();
    setNotice(`${kind === 'refund' ? 'Refund' : 'Credit note'} ${adjustment.reference} recorded for ${formatMoney(adjustment.amount)}.`);
  }

  async function recordAmc(customerId, input) {
    const payload = await recordAmcPayment(customerId, input);
    await profile.refresh();
    setNotice(`AMC payment recorded. ${payload.data.job.vehicle.registration || payload.data.job.reference} is now marked AMC paid.`);
  }

  if (profile.status === 'loading') return <p className="data-state" role="status">Loading customer account…</p>;

  if (profile.error && !profile.data) {
    return (
      <div className="app-empty">
        <span className="app-empty__mark" aria-hidden="true">—</span>
        <h2>This account could not be opened</h2>
        <p>{profile.error}</p>
      </div>
    );
  }

  if (!profile.data) return null;

  return (
    <div className="mgr-account-page">
      {notice ? <p className="form-notice" role="status">{notice}</p> : null}
      {error ? <p className="form-alert" role="alert">{error}</p> : null}

      <CustomerAccountView
        data={profile.data}
        backTo="/manager/customers"
        backLabel="Customer lookup"
        saving={profile.saving}
        onSaveBriefing={profile.saveBriefing}
        onSaveCustomer={async (input) => { await updateCustomer(customerId, input); await profile.refresh(); }}
        onIssueInvoice={issue}
        onDeleteInvoice={removeInvoice}
        onMergeCustomer={() => setMergeOpen(true)}
        onDeleteCustomer={removeCustomer}
        onPayInvoice={(invoice) => setPayingInvoice(invoice)}
        onRecordCustomerPayment={async (input) => { await recordCustomerPayment(customerId, input); await profile.refresh(); }}
        onRecordAmcPayment={() => setAmcPaymentOpen(true)}
        onMultiVehicleInvoice={() => setMultiOpen(true)}
        onCreditInvoice={(invoice) => setAdjusting({ invoice, kind: 'credit_note' })}
        onRefundInvoice={(invoice) => setAdjusting({ invoice, kind: 'refund' })}
        busyInvoiceId={busyId}
        onVehicleSaved={() => {
          profile.refresh();
          setNotice('Vehicle details updated.');
        }}
      />

      <PaymentDrawer
        invoice={payingInvoice}
        open={Boolean(payingInvoice)}
        onClose={() => setPayingInvoice(null)}
        onSubmit={recordPayment}
      />

      <MultiVehicleInvoiceDrawer
        customer={customer}
        jobs={profile.data?.jobs ?? []}
        open={multiOpen}
        onClose={() => setMultiOpen(false)}
        onSubmit={async (input) => { await createConsolidatedInvoiceRecord(input); await profile.refresh(); }}
      />

      <MergeCustomerDrawer customer={customer} open={mergeOpen} onClose={() => setMergeOpen(false)} onMerged={(id) => { setMergeOpen(false); navigate(`/manager/customers/${id}`); }} />
      <AmcPaymentDrawer
        customer={customer}
        jobs={profile.data?.jobs ?? []}
        open={amcPaymentOpen}
        onClose={() => setAmcPaymentOpen(false)}
        onSubmit={recordAmc}
      />

      <AdjustmentDrawer
        invoice={adjusting?.invoice}
        kind={adjusting?.kind}
        open={Boolean(adjusting)}
        onClose={() => setAdjusting(null)}
        onDone={adjustmentDone}
      />
    </div>
  );
}
