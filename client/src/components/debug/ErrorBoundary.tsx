import React, { Component, ErrorInfo, ReactNode } from 'react';
import { MdError } from 'react-icons/md';
import { isChunkLoadError, tryReloadOnceForStaleChunk } from '@/utils/lazyWithRetry';
import { reportApkCrash } from '@/lib/apkCrashReporter';

interface Props {
  children: ReactNode;
  fallback?: ReactNode;
}

interface State {
  hasError: boolean;
  error?: Error;
  errorInfo?: ErrorInfo;
}

export class ErrorBoundary extends Component<Props, State> {
  public state: State = {
    hasError: false
  };

  public static getDerivedStateFromError(error: Error): State {
    return { hasError: true, error };
  }

  public componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    console.error('ErrorBoundary caught an error:', error, errorInfo);
    const isChunk = isChunkLoadError(error);
    void reportApkCrash({
      errorType: isChunk ? 'chunk_load_error' : 'react_crash',
      severity: isChunk ? 'warning' : 'fatal',
      isFatal: !isChunk,
      errorName: error?.name || 'ReactRenderError',
      errorMessage: error?.message || 'Erreur fatale de rendu React',
      stackTrace: error?.stack || null,
      componentStack: errorInfo?.componentStack || null,
    });
    if (isChunk && tryReloadOnceForStaleChunk()) {
      return;
    }
    this.setState({
      error,
      errorInfo
    });
  }

  public render() {
    if (this.state.hasError) {
      if (this.props.fallback) {
        return this.props.fallback;
      }

      const isChunkError = isChunkLoadError(this.state.error);
      const isOffline = typeof navigator !== 'undefined' && navigator.onLine === false;

      if (isChunkError && isOffline) {
        return (
          <div className="min-h-screen flex items-center justify-center bg-slate-100 px-4">
            <div className="max-w-md w-full max-w-[calc(100vw-2rem)] bg-white rounded-xl shadow-lg border border-slate-200 p-6">
              <div className="flex items-center mb-3 gap-2">
                <MdError className="text-amber-500 text-2xl shrink-0" />
                <h2 className="text-lg font-semibold text-slate-900">
                  Écran non mis en cache hors-ligne
                </h2>
              </div>
              <p className="text-sm text-slate-600 mb-5 leading-relaxed">
                Vous êtes actuellement hors-ligne et cet écran n&apos;a pas encore été téléchargé localement.
                Votre session reste active : revenez à la page précédente ou reconnectez-vous un instant pour le synchroniser.
              </p>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => {
                    this.setState({ hasError: false, error: undefined, errorInfo: undefined });
                    window.history.back();
                  }}
                  className="flex-1 bg-emerald-700 text-white px-4 py-2 rounded-lg text-sm font-medium hover:bg-emerald-800 transition-colors whitespace-nowrap"
                >
                  Retour
                </button>
                <button
                  type="button"
                  onClick={() => this.setState({ hasError: false, error: undefined, errorInfo: undefined })}
                  className="flex-1 bg-slate-600 text-white px-4 py-2 rounded-lg text-sm font-medium hover:bg-slate-700 transition-colors whitespace-nowrap"
                >
                  Réessayer
                </button>
              </div>
            </div>
          </div>
        );
      }

      return (
        <div className="min-h-screen flex items-center justify-center bg-gray-100 px-4">
          <div className="max-w-md w-full bg-white rounded-lg shadow-lg p-6">
            <div className="flex items-center mb-4">
              <MdError className="text-red-500 text-2xl mr-2" />
              <h2 className="text-xl font-semibold text-gray-900">
                {isChunkError ? "Mise à jour de l'application" : "Une erreur s'est produite"}
              </h2>
            </div>

            <div className="mb-4">
              <p className="text-gray-600 mb-2">
                {isChunkError
                  ? "Une nouvelle version de SYSCoDi a été mise en ligne. Actualisez la page pour charger les derniers écrans."
                  : "L'application a rencontré une erreur inattendue. Veuillez recharger la page."}
              </p>

              {!isChunkError && this.state.error && (
                <details className="mt-4">
                  <summary className="cursor-pointer text-sm font-medium text-gray-700 mb-2">
                    Détails de l'erreur
                  </summary>
                  <div className="bg-gray-100 p-3 rounded text-xs font-mono text-gray-800 overflow-auto max-h-40">
                    <div className="mb-2">
                      <strong>Message:</strong> {this.state.error.message}
                    </div>
                    <div className="mb-2">
                      <strong>Stack:</strong>
                      <pre className="whitespace-pre-wrap mt-1">
                        {this.state.error.stack}
                      </pre>
                    </div>
                    {this.state.errorInfo && (
                      <div>
                        <strong>Component Stack:</strong>
                        <pre className="whitespace-pre-wrap mt-1">
                          {this.state.errorInfo.componentStack}
                        </pre>
                      </div>
                    )}
                  </div>
                </details>
              )}
            </div>
            
            <div className="flex space-x-3">
              <button
                onClick={() => window.location.reload()}
                className="flex-1 bg-blue-600 text-white px-4 py-2 rounded-md hover:bg-blue-700 transition-colors"
              >
                Recharger la page
              </button>
              <button
                onClick={() => this.setState({ hasError: false, error: undefined, errorInfo: undefined })}
                className="flex-1 bg-gray-600 text-white px-4 py-2 rounded-md hover:bg-gray-700 transition-colors"
              >
                Réessayer
              </button>
            </div>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}

export default ErrorBoundary;
