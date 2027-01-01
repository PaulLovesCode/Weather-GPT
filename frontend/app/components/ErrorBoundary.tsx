"use client";

import React, { Component, ErrorInfo, ReactNode } from "react";
import { AlertTriangle, RefreshCw } from "lucide-react";

interface Props {
  children: ReactNode;
  fallback?: ReactNode;
}

interface State {
  hasError: boolean;
  error: Error | null;
}

export class ErrorBoundary extends Component<Props, State> {
  public state: State = {
    hasError: false,
    error: null,
  };

  public static getDerivedStateFromError(error: Error): State {
    return { hasError: true, error };
  }

  public componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    console.error("AtmosphereAI ErrorBoundary caught an error:", error, errorInfo);
  }

  private handleReset = () => {
    this.setState({ hasError: false, error: null });
    if (typeof window !== "undefined") {
      window.location.reload();
    }
  };

  public render() {
    if (this.state.hasError) {
      if (this.props.fallback) {
        return this.props.fallback;
      }

      return (
        <div className="flex min-h-screen items-center justify-center bg-ink p-4 text-paper">
          <div className="w-full max-w-md space-y-4 rounded-xl border border-line bg-shell p-8 text-center">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-lg border border-line text-alert">
              <AlertTriangle className="h-5 w-5" aria-hidden="true" />
            </div>
            <h2 className="text-lg font-semibold text-paper">
              We couldn&apos;t show the weather
            </h2>
            <p className="text-sm leading-relaxed text-mist">
              The page ran into a problem. Reload to try again.
            </p>
            {this.state.error?.message && (
              <details className="text-left text-sm text-mist">
                <summary className="cursor-pointer select-none py-1">
                  Technical details
                </summary>
                <pre className="mt-2 overflow-x-auto rounded-lg border border-line bg-ink p-3 font-mono text-xs text-alert">
                  {this.state.error.message}
                </pre>
              </details>
            )}
            <button
              onClick={this.handleReset}
              className="flex min-h-11 w-full items-center justify-center gap-2 rounded-lg bg-paper px-4 py-2.5 text-sm font-medium text-ink transition-colors hover:bg-white"
            >
              <RefreshCw className="h-4 w-4" aria-hidden="true" />
              Reload page
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}

