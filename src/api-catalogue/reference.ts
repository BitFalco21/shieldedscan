import { isTestnet } from "@/lib/network";
import { API_CODE_EXAMPLES } from "./code-examples";
import { API_CONVENTIONS } from "./conventions";
import { API_ERRORS } from "./errors";
import { API_GROUPS } from "./index";
import { API_RATE_LIMITS } from "./rate-limits";
import {
  TESTNET_CODE_EXAMPLES,
  testnetConventions,
  testnetErrors,
  testnetGroups,
  testnetRateLimits,
} from "./testnet";

/**
 * What `/api-docs` prints on this network's site. The catalogue itself stays mainnet's, whole: the MCP
 * server, which reads mainnet, is generated from it.
 */
export const REFERENCE = isTestnet
  ? {
      groups: testnetGroups(API_GROUPS),
      rateLimits: testnetRateLimits(API_RATE_LIMITS),
      conventions: testnetConventions(API_CONVENTIONS),
      errors: testnetErrors(API_ERRORS),
      codeExamples: TESTNET_CODE_EXAMPLES,
    }
  : {
      groups: API_GROUPS,
      rateLimits: API_RATE_LIMITS,
      conventions: API_CONVENTIONS,
      errors: API_ERRORS,
      codeExamples: API_CODE_EXAMPLES,
    };
