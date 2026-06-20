export interface CommentFormProps {
  value: string;
  onChange: (value: string) => void;
  onSubmit: () => void;
  disabled?: boolean;
}

export function CommentForm({ value, onChange, onSubmit, disabled = false }: CommentFormProps) {
  return (
    <form
      className="form-stack"
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit();
      }}
    >
      <label className="field">
        <span className="field-label">Comment</span>
        <textarea className="textarea" value={value} onChange={(event) => onChange(event.target.value)} />
      </label>
      <button type="submit" className="btn btn-md btn-primary" disabled={disabled || !value.trim()}>
        {disabled ? 'Posting...' : 'Post comment'}
      </button>
    </form>
  );
}
