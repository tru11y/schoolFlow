import { claimKey, releaseKey } from "@/core/application/idempotency";
import { createReplayRoute } from "@/core/application/replay-route";
import { getPrincipal } from "@/presentation/auth/guards";

export const replayRoute = createReplayRoute({ getPrincipal, claimKey, releaseKey });
