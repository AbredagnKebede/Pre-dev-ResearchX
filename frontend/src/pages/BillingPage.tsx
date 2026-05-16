import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { billingApi, PaidTier } from '../utils/billingApi';
import { LoadingSpinner } from '../components/LoadingSpinner';
import { ErrorMessage } from '../components/ErrorMessage';

const PLANS: Array<{
  tier: PaidTier;
  name: string;
  description: string;
  highlights: string[];
}> = [
  {
    tier: 'basic',
    name: 'Basic',
    description: 'For validating a small number of research ideas.',
    highlights: ['5 researches/month', '500 chat messages/project', '180-day retention'],
  },
  {
    tier: 'premium',
    name: 'Premium',
    description: 'For active research workflows and collaboration.',
    highlights: ['Unlimited researches', '5,000 chat messages/project', 'Monitoring and collaboration'],
  },
  {
    tier: 'enterprise',
    name: 'Enterprise',
    description: 'For teams with custom retention and operational needs.',
    highlights: ['Custom retention', 'Unlimited chat', 'Enterprise controls'],
  },
];

export function BillingPage() {
  const queryClient = useQueryClient();
  const subscriptionQuery = useQuery({
    queryKey: ['billing', 'subscription'],
    queryFn: billingApi.getSubscription,
  });
  const invoicesQuery = useQuery({
    queryKey: ['billing', 'invoices'],
    queryFn: () => billingApi.getInvoices(10),
  });

  const refreshBillingState = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['billing'] }),
      queryClient.invalidateQueries({ queryKey: ['auth', 'me'] }),
    ]);
  };

  const subscribeMutation = useMutation({
    mutationFn: billingApi.subscribe,
    onSuccess: async (result) => {
      if (result.requires_confirmation && result.checkout_url) {
        window.location.assign(result.checkout_url);
        return;
      }
      await refreshBillingState();
    },
  });

  const updateMutation = useMutation({
    mutationFn: billingApi.update,
    onSuccess: refreshBillingState,
  });

  const cancelMutation = useMutation({
    mutationFn: billingApi.cancel,
    onSuccess: refreshBillingState,
  });

  const subscription = subscriptionQuery.data;
  const currentTier = subscription?.tier || 'free';
  const isBusy =
    subscribeMutation.isPending ||
    updateMutation.isPending ||
    cancelMutation.isPending;

  const formatDate = (value: string | null | undefined) =>
    value ? new Date(value).toLocaleDateString() : 'Not set';

  const handlePlanAction = (tier: PaidTier) => {
    if (currentTier === 'free' || subscription?.status === 'checkout_pending') {
      subscribeMutation.mutate(tier);
      return;
    }
    updateMutation.mutate(tier);
  };

  return (
    <div className="min-h-screen bg-gray-50">
      <nav className="bg-white shadow">
        <div className="mx-auto flex h-16 max-w-7xl items-center justify-between px-4 sm:px-6 lg:px-8">
          <div className="flex items-center gap-4">
            <Link to="/dashboard" className="text-sm text-indigo-600 hover:text-indigo-500">
              Back to Dashboard
            </Link>
            <h1 className="text-xl font-bold text-gray-900">Billing</h1>
          </div>
        </div>
      </nav>

      <main className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
        {subscriptionQuery.isLoading && <LoadingSpinner />}
        {subscriptionQuery.error && (
          <ErrorMessage message="Failed to load billing subscription." />
        )}

        {subscription && (
          <div className="space-y-8">
            <section className="rounded-lg bg-white p-6 shadow">
              <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-start">
                <div>
                  <p className="text-sm font-medium uppercase tracking-wide text-gray-500">
                    Current plan
                  </p>
                  <h2 className="mt-1 text-3xl font-bold capitalize text-gray-900">
                    {subscription.tier}
                  </h2>
                  <p className="mt-2 text-sm text-gray-600">
                    Status: <span className="font-medium">{subscription.status}</span>
                  </p>
                  <p className="mt-1 text-sm text-gray-600">
                    Period ends: {formatDate(subscription.current_period_end)}
                  </p>
                </div>

                {subscription.cancel_at_period_end ? (
                  <div className="rounded-md bg-yellow-50 px-4 py-3 text-sm text-yellow-800">
                    Your plan is scheduled to end on {formatDate(subscription.current_period_end)}.
                  </div>
                ) : currentTier !== 'free' ? (
                  <button
                    disabled={isBusy}
                    onClick={() => cancelMutation.mutate()}
                    className="rounded-md border border-red-300 px-4 py-2 text-sm font-medium text-red-700 hover:bg-red-50 disabled:opacity-60"
                  >
                    Cancel at Period End
                  </button>
                ) : null}
              </div>

              <dl className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-3">
                <Limit label="Research/month" value={subscription.limits.researches_per_month} />
                <Limit label="Chat/project" value={subscription.limits.chat_messages_per_project} />
                <Limit label="Retention days" value={subscription.limits.retention_days} />
              </dl>
            </section>

            <section>
              <h2 className="text-lg font-semibold text-gray-900">Plans</h2>
              <div className="mt-4 grid gap-4 md:grid-cols-3">
                {PLANS.map((plan) => {
                  const isCurrent = currentTier === plan.tier;
                  return (
                    <article key={plan.tier} className="rounded-lg bg-white p-6 shadow">
                      <h3 className="text-xl font-semibold text-gray-900">{plan.name}</h3>
                      <p className="mt-2 text-sm text-gray-600">{plan.description}</p>
                      <ul className="mt-4 space-y-2 text-sm text-gray-700">
                        {plan.highlights.map((highlight) => (
                          <li key={highlight}>{highlight}</li>
                        ))}
                      </ul>
                      <button
                        disabled={isBusy || isCurrent}
                        onClick={() => handlePlanAction(plan.tier)}
                        className="mt-6 w-full rounded-md bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-700 disabled:bg-gray-300"
                      >
                        {isCurrent ? 'Current Plan' : currentTier === 'free' ? 'Subscribe' : 'Switch Plan'}
                      </button>
                    </article>
                  );
                })}
              </div>
            </section>

            <section className="rounded-lg bg-white p-6 shadow">
              <h2 className="text-lg font-semibold text-gray-900">Invoices</h2>
              {invoicesQuery.isLoading && <p className="mt-4 text-sm text-gray-500">Loading invoices...</p>}
              {invoicesQuery.data?.data.length === 0 && (
                <p className="mt-4 text-sm text-gray-500">No invoices yet.</p>
              )}
              <ul className="mt-4 divide-y divide-gray-200">
                {invoicesQuery.data?.data.map((invoice) => (
                  <li key={invoice.id} className="flex items-center justify-between py-3 text-sm">
                    <span className="text-gray-700">
                      {(invoice.amount / 100).toFixed(2)} {invoice.currency.toUpperCase()} - {invoice.status}
                    </span>
                    {invoice.pdfUrl && (
                      <a className="text-indigo-600 hover:text-indigo-500" href={invoice.pdfUrl}>
                        PDF
                      </a>
                    )}
                  </li>
                ))}
              </ul>
            </section>

            {(subscribeMutation.error || updateMutation.error || cancelMutation.error) && (
              <ErrorMessage message="Billing action failed. Please try again or contact support." />
            )}
          </div>
        )}
      </main>
    </div>
  );
}

function Limit({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded-md bg-gray-50 p-4">
      <dt className="text-sm font-medium text-gray-500">{label}</dt>
      <dd className="mt-1 text-lg font-semibold text-gray-900">
        {value === -1 ? 'Unlimited' : value}
      </dd>
    </div>
  );
}
