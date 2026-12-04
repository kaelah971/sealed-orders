import { App } from "./App";
import { Demo } from "./Demo";
import { Landing } from "./Landing";
import { QDay } from "./QDay";
import { Tx } from "./Tx";
import { Watch } from "./Watch";

const path = window.location.pathname.replace(/\/+$/, "") || "/";

export function Root() {
  if (path.startsWith("/tx")) return <Tx />;
  if (path === "/watch") return <Watch />;
  if (path === "/qday") return <QDay />;
  if (path === "/demo") return <Demo />;
  if (path === "/console") return <App />;
  return <Landing />;
}
