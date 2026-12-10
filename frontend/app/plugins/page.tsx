import { Plugins } from "@/features/plugins/Plugins";
import { type Metadata } from "next";

export const metadata: Metadata = {
  title: "Plugins - GRDW",
  description: "Skills and connectors for your chat agent.",
};

export default function PluginsPage() {
  return <Plugins />;
}
