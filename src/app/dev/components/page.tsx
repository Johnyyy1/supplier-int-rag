import { notFound } from "next/navigation";
import { ComponentPlayground } from "./playground";

export default function ComponentsPage() {
  if (process.env.NODE_ENV !== "development") notFound();
  return <ComponentPlayground />;
}
