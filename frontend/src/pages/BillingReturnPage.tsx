import { useEffect } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Link, useLocation } from 'react-router-dom';

export function BillingReturnPage({ status }: { status: 'success' | 'cancel' }) {
  const queryClient = useQueryClient();
  const location = useLocation();

  useEffect(() => {
    void queryClient.invalidateQueries({ queryKey: ['billing'] });
  }, [queryClient]);

  const isSuccess = status === 'success';
  const sessionId = new URLSearchParams(location.search).get('session_id');

  return (
    <div className="flex min-h-screen items-center justify-center bg-gray-50 px-4">
      <div className="max-w-md rounded-lg bg-white p-8 text-center shadow">
        <h1 className="text-2xl font-bold text-gray-900">
          {isSuccess ? 'Checkout Complete' : 'Checkout Cancelled'}
        </h1>
        <p className="mt-3 text-sm text-gray-600">
          {isSuccess
            ? 'Stripe confirmed the checkout return. Your plan will update as soon as the verified webhook is processed.'
            : 'No billing changes were made. You can choose a plan whenever you are ready.'}
        </p>
        {sessionId && (
          <p className="mt-3 break-all rounded bg-gray-50 p-2 text-xs text-gray-500">
            Session: {sessionId}
          </p>
        )}
        <div className="mt-6 flex justify-center gap-3">
          <Link
            to="/billing"
            className="rounded-md bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-700"
          >
            View Billing
          </Link>
          <Link
            to="/dashboard"
            className="rounded-md border border-gray-300 px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50"
          >
            Dashboard
          </Link>
        </div>
      </div>
    </div>
  );
}
