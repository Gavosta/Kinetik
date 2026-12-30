import { Component, type ErrorInfo, type ReactNode } from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';

interface ErrorBoundaryProps {
  children: ReactNode;
  scope?: 'app' | 'tab';
  resetKey?: string;
}

interface ErrorBoundaryState {
  hasError: boolean;
  error: Error | null;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = {
    hasError: false,
    error: null,
  };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { hasError: true, error };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('[Kinetik ErrorBoundary]', error, info.componentStack);
  }

  componentDidUpdate(prevProps: ErrorBoundaryProps): void {
    if (this.state.hasError && prevProps.resetKey !== this.props.resetKey) {
      this.setState({ hasError: false, error: null });
    }
  }

  handleRetry = (): void => {
    this.setState({ hasError: false, error: null });
  };

  render(): ReactNode {
    if (!this.state.hasError) return this.props.children;

    const isApp = this.props.scope === 'app';

    return (
      <div
        role="alert"
        className={
          isApp
            ? 'min-h-screen bg-[#F7F8FA] text-[#111827] flex items-center justify-center p-6'
            : 'bg-white rounded-2xl border border-[#FECACA] p-6 sm:p-8 text-center max-w-lg mx-auto my-8'
        }
      >
        <div className={isApp ? 'bg-white rounded-2xl border border-[#E5E9F0] p-6 sm:p-8 max-w-md w-full text-center shadow-sm' : ''}>
          <div className="w-12 h-12 rounded-2xl bg-[#FEF2F2] text-[#DC3B2A] flex items-center justify-center mx-auto mb-4">
            <AlertTriangle className="w-6 h-6" />
          </div>
          <h2 className="text-lg font-bold text-[#111827]">
            {isApp ? 'Une erreur est survenue' : 'Impossible d’afficher cet onglet'}
          </h2>
          <p className="text-sm text-[#6B7280] mt-1.5">
            Vos données locales ne sont pas affectées. Vous pouvez réessayer ou recharger l’application.
          </p>

          <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
            <button
              type="button"
              onClick={this.handleRetry}
              className="h-10 px-4 rounded-xl bg-[#111827] hover:bg-[#1F2937] text-white text-sm font-medium inline-flex items-center gap-2 cursor-pointer"
            >
              <RefreshCw className="w-4 h-4" />
              Réessayer
            </button>
            {isApp && (
              <button
                type="button"
                onClick={() => window.location.reload()}
                className="h-10 px-4 rounded-xl border border-[#E5E9F0] bg-white hover:bg-[#F7F8FA] text-[#111827] text-sm font-medium cursor-pointer"
              >
                Recharger
              </button>
            )}
          </div>

          {this.state.error?.message && (
            <details className="mt-5 text-left">
              <summary className="text-xs text-[#6B7280] cursor-pointer hover:text-[#111827]">
                Détails techniques
              </summary>
              <pre className="mt-2 p-3 rounded-xl bg-[#F3F4F6] text-[11px] font-mono text-[#4B5563] overflow-x-auto whitespace-pre-wrap break-words">
                {this.state.error.message}
              </pre>
            </details>
          )}
        </div>
      </div>
    );
  }
}
