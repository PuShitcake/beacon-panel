export const visibleContentVersions = <T extends { version_type: string }>(versions: T[], showBeta = false): T[] =>
    versions.filter((version) => version.version_type === 'release' || (showBeta && version.version_type === 'beta'));

export const preferredContentVersion = <T extends { version_type: string }>(versions: T[]): T | undefined =>
    versions.find((version) => version.version_type === 'release') ??
    versions.find((version) => version.version_type === 'beta');
