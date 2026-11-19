import { Component } from 'react';
import { Link } from 'react-router-dom';

class ErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, errorMessage: '' };
  }

  static getDerivedStateFromError(error) {
    return {
      hasError: true,
      errorMessage: error?.message || 'An unexpected rendering error occurred.',
    };
  }

  componentDidCatch(error, info) {
    console.error('[ErrorBoundary] Uncaught UI error:', error, info?.componentStack);
  }

  componentDidUpdate(prevProps) {
    if (this.state.hasError && prevProps.resetKey !== this.props.resetKey) {
      this.setState({ hasError: false, errorMessage: '' });
    }
  }

  handleReset = () => {
    this.setState({ hasError: false, errorMessage: '' });
  };

  render() {
    if (this.state.hasError) {
      return (
        <main className="page-layout" role="alert">
          <section className="page-content" style={{ paddingTop: 'calc(var(--nav-height) + 64px)', paddingBottom: '80px' }}>
            <div className="container">
              <div
                className="empty-state"
                style={{
                  maxWidth: '560px',
                  margin: '0 auto',
                  padding: '48px 32px',
                  background: 'var(--court-card)',
                  border: '1px solid var(--court-border)',
                  borderRadius: 'var(--radius-lg)',
                }}
              >
                <div className="empty-state-icon" aria-hidden="true">!</div>
                <h1 className="section-title" style={{ fontSize: '1.6rem', marginBottom: '10px' }}>
                  Something went wrong
                </h1>
                <p className="empty-state-text" style={{ marginBottom: '24px', color: 'var(--text-secondary)' }}>
                  {this.state.errorMessage}
                </p>
                <div style={{ display: 'flex', gap: '12px', justifyContent: 'center', flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    onClick={this.handleReset}
                    className="filter-tab active"
                  >
                    Try Again
                  </button>
                  <Link
                    to="/"
                    onClick={this.handleReset}
                    className="filter-tab"
                  >
                    Return to Match Center
                  </Link>
                </div>
              </div>
            </div>
          </section>
        </main>
      );
    }

    return this.props.children;
  }
}

export default ErrorBoundary;
