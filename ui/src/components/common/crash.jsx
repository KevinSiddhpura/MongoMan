import { Component } from 'react';
import { ErrorNote, Row } from '@/components/common/bits';
import { Button } from '@/components/ui/button';

/** Shows what went wrong when a part of the page can't be drawn. Without this, React leaves the window empty. */
export class Crash extends Component {
  state = { error: null };

  static getDerivedStateFromError(error) { return { error }; }

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    return (
      <div className="mx-auto grid w-full max-w-3xl gap-5 px-6 py-12">
        <h1 className="display text-4xl">This page couldn't be shown</h1>
        <ErrorNote error={{ title: 'Something went wrong while drawing it', detail: String(error?.message ?? error), fix: 'Load the page again. A move, backup or other work that was running goes on.' }} />
        <Row>
          <Button onClick={() => window.location.reload()}>Load again</Button>
          <Button variant="outline" onClick={() => { window.location.hash = '/home'; window.location.reload(); }}>Go to Home</Button>
        </Row>
      </div>
    );
  }
}
