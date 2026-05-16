import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ApiError } from '../utils/types';

export function BillingUpgradePrompt() {
  const [error, setError] = useState<ApiError | null>(null);

  useEffect(() => {
    const listener = (event: Event) => {
      setError((event as CustomEvent<ApiError>).detail);
    };

    window.addEventListener('billing-upgrade-required', listener);
    return () => window.removeEventListener('billing-upgrade-required', listener);
  }, []);

  if (!error) return null;

  return (
    <div className="fixed bottom-4 right-4 z-50 max-w-sm rounded-lg border border-indigo-200 bg-white p-4 shadow-lg">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h2 className="text-sm font-semibold text-gray-900">Plan limit reached</h2>
          <p className="mt-1 text-sm text-gray-600">{error.message}</p>
          {error.current_tier && (
            <p className="mt-1 text-xs text-gray-500">Current plan: {error.current_tier}</p>
          )}
        </div>
        <button
          type="button"
          className="text-gray-400 hover:text-gray-600"
          onClick={() => setError(null)}
          aria-label="Dismiss upgrade prompt"
        >
          x
        </button>
      </div>
      <Link
        to="/billing"
        onClick={() => setError(null)}
        className="mt-4 inline-flex rounded-md bg-indigo-600 px-3 py-2 text-sm font-medium text-white hover:bg-indigo-700"
      >
        View Plans
      </Link>
    </div>
  );
}
