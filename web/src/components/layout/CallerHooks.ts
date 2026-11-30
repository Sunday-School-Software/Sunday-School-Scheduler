import { useOutletContext } from "react-router";
import type { Caller } from "../../model/Caller.ts";

// The signed-in person, for pages that SignedInLayout shows. It renders them
// only once it knows who that is.
export const useCaller = () => useOutletContext<Caller>();
