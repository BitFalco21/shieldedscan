import { readJsonCapped } from "../body-limit";

/** The longest answer asked for, an exchange's whole coin list, is about 2 MB. */
const MAX_ANSWER_BYTES = 4 * 1024 * 1024;

/** Every JSON answer of the collector is read through here: it runs in a small heap. */
export const readJson = (res: Response): Promise<unknown> => readJsonCapped(res, MAX_ANSWER_BYTES);
