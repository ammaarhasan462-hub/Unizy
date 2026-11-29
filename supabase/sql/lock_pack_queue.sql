-- Applied 29 Nov 2026 (migration lock_pack_queue_functions).
-- claim_pack_module() and finish_pack_module() run the hand-written pack queue (tools/packs/QUEUE.md). They were
-- executable by PUBLIC, so anon visitors could call them via /rest/v1/rpc/... and lock modules or release locks.
-- The pack-writing runs call them as postgres over SQL, which keeps its explicit grant (as does service_role).
revoke execute on function public.claim_pack_module() from public, anon, authenticated;
revoke execute on function public.finish_pack_module(text) from public, anon, authenticated;
