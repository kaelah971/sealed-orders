import { App } from "./App";
import { Demo } from "./Demo";
import { Landing } from "./Landing";

const path = window.location.pathname.replace(/\/+$/, "") || "/";

export function Root() {
  if (path === "/demo") return <Demo />;
  if (path === "/console") return <App />;
  return <Landing />;
}
