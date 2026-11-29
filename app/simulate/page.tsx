import { Screen } from "@/components/Screen";
import { SimulateReply } from "@/components/SimulateReply";

export const dynamic = "force-dynamic";

export default function Simulate() {
  return (
    <Screen title="Simulate a reply" sub="Pretend to be a creator. If an invite ID is in more than one campaign, the latest campaign is used.">
      <SimulateReply />
    </Screen>
  );
}
