import { deleteSlot } from "@/app/(app)/students/actions";
import { replayRoute } from "@/presentation/offline/replay-route";

// Suppression d'un créneau d'emploi du temps, rejouable hors-ligne.
export const POST = replayRoute((body) => deleteSlot(body as never));
