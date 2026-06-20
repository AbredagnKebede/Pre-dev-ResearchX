export interface PlanCardProps {
  name: string;
  price: string;
  description: string;
  selected?: boolean;
  onSelect: () => void;
}

export function PlanCard({ name, price, description, selected = false, onSelect }: PlanCardProps) {
  return (
    <article className={`card plan-card${selected ? ' is-selected' : ''}`}>
      <div>
        <h2 className="card-title">{name}</h2>
        <p className="plan-price">{price}</p>
        <p className="plan-description">{description}</p>
      </div>
      <button type="button" className={`btn btn-md ${selected ? 'btn-secondary' : 'btn-primary'} plan-action`} onClick={onSelect}>
        {selected ? 'Current plan' : 'Select plan'}
      </button>
    </article>
  );
}
