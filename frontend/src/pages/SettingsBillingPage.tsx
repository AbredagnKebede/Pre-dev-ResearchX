import { InvoiceTable } from '../components/billing/InvoiceTable';
import { PlanCard } from '../components/billing/PlanCard';
import { EmptyState } from '../components/common/EmptyState';
import { LoadingSpinner } from '../components/common/LoadingSpinner';
import { useInvoices, useSubscribe, useSubscription, useUpdateSubscription, useCancelSubscription } from '../hooks/useBilling';
import { openExternalUrl } from '../lib/download';
import type { UserTier } from '../types';

const plans: Array<{ tier: Exclude<UserTier, 'free'>; name: string; price: string; description: string }> = [
  { tier: 'basic', name: 'Basic', price: '$19/mo', description: 'For individual research workflows.' },
  { tier: 'premium', name: 'Premium', price: '$49/mo', description: 'For frequent report generation and export.' },
  { tier: 'enterprise', name: 'Enterprise', price: 'Custom', description: 'For teams with governance and admin needs.' },
];

export default function SettingsBillingPage() {
  const subscriptionQuery = useSubscription();
  const invoicesQuery = useInvoices();
  const subscribe = useSubscribe();
  const updateSubscription = useUpdateSubscription();
  const cancelSubscription = useCancelSubscription();
  const currentTier = subscriptionQuery.data?.tier;
  const renewalDate = subscriptionQuery.data?.currentPeriodEnd
    ? new Date(subscriptionQuery.data.currentPeriodEnd).toLocaleDateString()
    : null;

  const handlePlanSelect = (tier: Exclude<UserTier, 'free'>) => {
    const mutation = currentTier ? updateSubscription : subscribe;

    mutation.mutate(
      { tier },
      {
        onSuccess: (portal) => {
          if (portal.url) {
            openExternalUrl(portal.url);
          }
        },
      },
    );
  };

  return (
    <div className="page-stack">
      <header className="page-header">
        <div>
          <p className="page-kicker">Settings</p>
          <h1>Billing</h1>
          <p className="page-subtitle">Review subscription status, plan options, and invoice history.</p>
        </div>
      </header>

      <section className="card card-accented">
        <div className="card-header">
          <div>
            <h2 className="card-title">Current subscription</h2>
            <p className="card-subtitle">
              {subscriptionQuery.isLoading
                ? 'Loading subscription status.'
                : currentTier
                  ? `${currentTier} plan${renewalDate ? `, renews on ${renewalDate}` : ''}.`
                  : 'No active paid plan.'}
            </p>
          </div>
          {currentTier ? <span className={`badge badge-${currentTier}`}>{currentTier}</span> : <span className="badge badge-free">Free</span>}
        </div>
        {subscriptionQuery.isLoading ? <LoadingSpinner label="Loading subscription" /> : null}
        {subscriptionQuery.isError ? <div className="status-message status-message-error">{subscriptionQuery.error.message}</div> : null}
        {currentTier ? (
          <div className="form-actions">
            <span className="status-meta">Status: {subscriptionQuery.data?.status}</span>
            <button
              type="button"
              className="btn btn-md btn-danger"
              disabled={cancelSubscription.isPending}
              onClick={() => cancelSubscription.mutate()}
            >
              {cancelSubscription.isPending ? 'Cancelling...' : 'Cancel plan'}
            </button>
          </div>
        ) : null}
      </section>

      <section className="plan-grid" aria-label="Plans">
        {plans.map((plan) => (
          <PlanCard
            key={plan.tier}
            name={plan.name}
            price={plan.price}
            description={plan.description}
            selected={plan.tier === currentTier}
            onSelect={() => {
              if (plan.tier !== currentTier) {
                handlePlanSelect(plan.tier);
              }
            }}
          />
        ))}
      </section>

      {subscribe.isError ? <div className="status-message status-message-error">{subscribe.error.message}</div> : null}
      {updateSubscription.isError ? <div className="status-message status-message-error">{updateSubscription.error.message}</div> : null}
      {cancelSubscription.isError ? <div className="status-message status-message-error">{cancelSubscription.error.message}</div> : null}

      <section className="card">
        <div className="card-header">
          <div>
            <h2 className="card-title">Invoices</h2>
            <p className="card-subtitle">Recent billing documents and payment status.</p>
          </div>
        </div>
        {invoicesQuery.isLoading ? <LoadingSpinner label="Loading invoices" /> : null}
        {invoicesQuery.isError ? <div className="status-message status-message-error">{invoicesQuery.error.message}</div> : null}
        {invoicesQuery.data && invoicesQuery.data.length > 0 ? <InvoiceTable invoices={invoicesQuery.data} /> : null}
        {invoicesQuery.data?.length === 0 ? <EmptyState title="No invoices yet" description="Invoices appear after your first billing cycle." /> : null}
      </section>
    </div>
  );
}
