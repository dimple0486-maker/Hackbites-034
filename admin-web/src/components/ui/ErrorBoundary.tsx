import React from "react";
import { ErrorState } from "@/components/ui/States";

interface State {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode; title?: string },
  State
> {
  public state: State = { hasError: false, message: "" };

  public static getDerivedStateFromError(err: Error): State {
    return { hasError: true, message: err.message || "Unexpected rendering error" };
  }

  public render() {
    if (this.state.hasError) {
      return (
        <div className="h-full w-full flex items-center justify-center p-6">
          <ErrorState
            title={this.props.title ?? "Module Error"}
            message={this.state.message}
            onRetry={() => this.setState({ hasError: false, message: "" })}
          />
        </div>
      );
    }
    return this.props.children;
  }
}
