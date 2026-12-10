import { Component, type ErrorInfo, type ReactNode } from 'react';

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  public state: ErrorBoundaryState = {
    hasError: false,
  };

  public static getDerivedStateFromError(_error: Error): ErrorBoundaryState {
    return {
      hasError: true,
    };
  }

  public componentDidCatch(error: Error, errorInfo: ErrorInfo): void {
    if (import.meta.env.DEV) console.error('Application ErrorBoundary caught:', error, errorInfo);
  }

  public render(): ReactNode {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen flex items-center justify-center bg-[#F7F9F8] p-6 text-[#102421]">
          <div role="alert" className="max-w-lg rounded-xl border border-[#DCE4E1] bg-white p-6 space-y-3">
            <h1 className="text-lg font-bold">Application Error</h1>
            <p className="text-sm text-[#4A615D]">
              An error occurred while processing data or permissions.
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="min-h-[44px] rounded-lg bg-[#087F73] px-4 py-2 text-sm font-medium text-white hover:bg-[#06665C] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#087F73]"
            >
              Reload Application
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
