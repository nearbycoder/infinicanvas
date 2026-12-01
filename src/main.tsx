import { createRoot } from "react-dom/client";
import "@fontsource-variable/geist";
import App from "./app/App";
import { ThemeProvider } from "./theme/ThemeProvider";

createRoot(document.getElementById("root")!).render(
  <ThemeProvider>
    <App />
  </ThemeProvider>,
);
