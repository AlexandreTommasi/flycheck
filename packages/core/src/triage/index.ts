import { Finding } from "../types";
import { findFiles } from "./files";
import { detectDangerousPatterns } from "./dangerousPatterns";
import { detectSecrets } from "./secrets";
import { deduplicateFindings } from "../shared/expandToBlock";

// Re-exported so orchestrators can count the files a run covered (`totalFiles`
// in the run summary) using exactly the same discovery rules as the scan.
export { findFiles } from "./files";

export async function scanWorkspace(rootPath: string): Promise<Finding[]> {
  const files = await findFiles(rootPath);

  const results = await Promise.all(
    files.map(async (file) => {
      const [secrets, patterns] = await Promise.all([
        detectSecrets(file),
        Promise.resolve(detectDangerousPatterns(file)),
      ]);
      return [...secrets, ...patterns];
    })
  );

  return deduplicateFindings(results.flat());
}
