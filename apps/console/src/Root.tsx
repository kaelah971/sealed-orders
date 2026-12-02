import { App } from "./App";
import { Demo } from "./Demo";
import { Landing } from "./Landing";
import { Tx } from "./Tx";

const path = window.location.pathname.replace(/\/+$/, "") || "/";

export function Root() {
  if (path.startsWith("/tx")) return <Tx />;
  if (path === "/demo") return <Demo />;
  if (path === "/console") return <App />;
  return <Landing />;
}
