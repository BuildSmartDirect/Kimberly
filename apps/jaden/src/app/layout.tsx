import type { ReactNode } from "react";

export const metadata = {
  title: "Jaden",
  description: "Email campaign agent for Kimberly.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
