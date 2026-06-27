import { useNavigate } from 'react-router-dom';
import { useSubmitResearch, useSubmitResearchForm } from '../hooks/useResearch';

const implementationOptions = [
  { label: 'Start a business', value: 'start_business' },
  { label: 'Validate an idea', value: 'validate_idea' },
  { label: 'Enter a market', value: 'market_entry' },
  { label: 'Support investment diligence', value: 'investment_diligence' },
];

const budgetOptions = ['Under $50k', '$50k-$100k', '$100k-$500k', '$500k+'];
const timelineOptions = ['30 days', '3 months', '6 months', '12 months'];

export default function NewResearchPage() {
  const navigate = useNavigate();
  const form = useSubmitResearchForm();
  const submitResearch = useSubmitResearch();
  const targetLocations = form.watch('targetLocations');
  const constraints = form.watch('constraints');

  const updateArrayValue = (name: 'targetLocations' | 'constraints', index: number, value: string) => {
    const values = [...form.getValues(name)];
    values[index] = value;
    form.setValue(name, values, { shouldDirty: true, shouldValidate: true });
  };

  const appendArrayValue = (name: 'targetLocations' | 'constraints') => {
    form.setValue(name, [...form.getValues(name), ''], { shouldDirty: true });
  };

  const removeArrayValue = (name: 'targetLocations' | 'constraints', index: number) => {
    const values = form.getValues(name).filter((_, currentIndex) => currentIndex !== index);
    form.setValue(name, values.length > 0 ? values : [''], { shouldDirty: true, shouldValidate: true });
  };

  return (
    <div className="page-stack">
      <header className="page-header">
        <div>
          <p className="page-kicker">New Research</p>
          <h1>Create a research report</h1>
          <p className="page-subtitle">Turn a business question into a structured, versioned research workspace.</p>
        </div>
      </header>

      <form
        className="content-grid"
        onSubmit={form.handleSubmit((values) => {
          submitResearch.mutate(
            {
              ...values,
              targetLocations: values.targetLocations.filter(Boolean),
              constraints: values.constraints.filter(Boolean),
            },
            {
              onSuccess: (research) => navigate(`/research/${research.id}`),
            },
          );
        })}
      >
        <section className="card card-accented form-stack">
          <label className="field">
            <span className="field-label">Report title</span>
            <input className="input input-lg" placeholder="AI Regulation in Global Markets" {...form.register('title')} />
            {form.formState.errors.title ? <span className="field-error-msg">{form.formState.errors.title.message}</span> : null}
          </label>

          <label className="field">
            <span className="field-label">Research description</span>
            <textarea
              className="textarea textarea-lg"
              placeholder="State the decision, audience, timeframe, and what a useful answer should include."
              {...form.register('description')}
            />
            {form.formState.errors.description ? (
              <span className="field-error-msg">{form.formState.errors.description.message}</span>
            ) : null}
          </label>

          <div className="field-grid">
            <label className="field">
              <span className="field-label">Industry</span>
              <input className="input" placeholder="Healthcare, fintech, energy" {...form.register('industry')} />
            </label>

            <label className="field">
              <span className="field-label">Implementation intent</span>
              <select className="select" {...form.register('implementationIntent')}>
                <option value="">Not specified</option>
                {implementationOptions.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="field-grid">
            <label className="field">
              <span className="field-label">Budget range</span>
              <select className="select" {...form.register('budgetRange')}>
                <option value="">Not specified</option>
                {budgetOptions.map((option) => (
                  <option key={option} value={option}>
                    {option}
                  </option>
                ))}
              </select>
            </label>

            <label className="field">
              <span className="field-label">Timeline goal</span>
              <select className="select" {...form.register('timelineGoal')}>
                <option value="">Not specified</option>
                {timelineOptions.map((option) => (
                  <option key={option} value={option}>
                    {option}
                  </option>
                ))}
              </select>
            </label>
          </div>
        </section>

        <aside className="form-stack">
          <section className="card form-stack">
            <div className="card-header">
              <div>
                <h2 className="card-title">Target locations</h2>
                <p className="card-subtitle">Markets or regions the report should compare.</p>
              </div>
            </div>
            {targetLocations.map((location, index) => (
              <div key={`target-location-${index}`} className="inline-field-row">
                <input
                  className="input"
                  placeholder="USA, UK, Ethiopia"
                  value={location}
                  onChange={(event) => updateArrayValue('targetLocations', index, event.target.value)}
                />
                <button
                  type="button"
                  className="btn btn-sm btn-secondary"
                  onClick={() => removeArrayValue('targetLocations', index)}
                  disabled={targetLocations.length === 1}
                >
                  Remove
                </button>
              </div>
            ))}
            <button type="button" className="btn btn-md btn-secondary" onClick={() => appendArrayValue('targetLocations')}>
              Add location
            </button>
          </section>

          <section className="card form-stack">
            <div className="card-header">
              <div>
                <h2 className="card-title">Constraints</h2>
                <p className="card-subtitle">Known limits, assumptions, or exclusions.</p>
              </div>
            </div>
            {constraints.map((constraint, index) => (
              <div key={`constraint-${index}`} className="inline-field-row">
                <input
                  className="input"
                  placeholder="No technical background"
                  value={constraint}
                  onChange={(event) => updateArrayValue('constraints', index, event.target.value)}
                />
                <button
                  type="button"
                  className="btn btn-sm btn-secondary"
                  onClick={() => removeArrayValue('constraints', index)}
                  disabled={constraints.length === 1}
                >
                  Remove
                </button>
              </div>
            ))}
            <button type="button" className="btn btn-md btn-secondary" onClick={() => appendArrayValue('constraints')}>
              Add constraint
            </button>
          </section>

          {submitResearch.isError ? <div className="status-message status-message-error">{submitResearch.error.message}</div> : null}

          <div className="form-actions">
            <button type="button" className="btn btn-md btn-secondary" onClick={() => navigate('/dashboard')}>
              Cancel
            </button>
            <button type="submit" className="btn btn-md btn-primary" disabled={submitResearch.isPending}>
              {submitResearch.isPending ? 'Submitting...' : 'Generate report'}
            </button>
          </div>
        </aside>
      </form>
    </div>
  );
}
