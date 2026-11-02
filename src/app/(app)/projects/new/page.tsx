import type { Metadata } from "next";
import { NewProjectForm } from "@/components/app/new-project-form";
import { repository } from "@/lib/repository";

export const metadata: Metadata = { title: "Nové porovnání" };

export default async function NewProjectPage() {
  const suppliers = await repository.listSuppliers();
  return <NewProjectForm supplierOptions={suppliers.map((supplier) => supplier.name)} />;
}
