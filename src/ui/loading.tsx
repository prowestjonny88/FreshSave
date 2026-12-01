export function LoadingView() {
  return (
    <div className="page-loading">
      <span className="sr-only" role="status">
        Loading FreshSave…
      </span>
      <div className="page-loading-shapes" aria-hidden="true">
        <div />
        <div />
        <div />
      </div>
    </div>
  );
}
