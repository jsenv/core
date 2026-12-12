import { Component } from "preact";

/**
 * Says the component rendering it is gone: its unmount. Not an effect cleanup —
 * a Suspense park runs every cleanup of what it parks, and keeps it (see
 * loading_park.js). A class component's componentWillUnmount runs at the
 * unmount alone: the park unmounts a copy of the tree with no component in it.
 */
export class LeaveWatcher extends Component {
  componentWillUnmount() {
    this.props.onLeave();
  }
  render() {
    return null;
  }
}
