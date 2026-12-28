interface StatusNoticeProps {
  kind: 'info' | 'error' | 'loading'
  message: string
}

export function StatusNotice({ kind, message }: StatusNoticeProps) {
  if (kind === 'error') {
    return (
      <div className="qc-notice qc-notice-error" role="alert">
        {message}
      </div>
    )
  }
  if (kind === 'loading') {
    return (
      <div className="qc-notice qc-notice-loading" role="status">
        <span className="qc-spinner" aria-hidden="true" />
        {message}
      </div>
    )
  }
  return (
    <div className="qc-notice qc-notice-info" role="status">
      {message}
    </div>
  )
}
