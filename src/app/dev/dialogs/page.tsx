import { notFound } from "next/navigation";
import { DialogPlayground } from "./playground";

export default function DialogsPage() {
  if (process.env.NODE_ENV !== "development") notFound();
  return <DialogPlayground />;
}
