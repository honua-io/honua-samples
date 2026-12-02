export const defaultPolicyStatement = 'The contents of this web page are public domain';

export function assertConfirmedLicense(source) {
  if (!source.license || !source.licenseUrl) {
    throw new Error('Source has no confirmed license and cannot be loaded');
  }
}

export function assertNativeSpatialReference(metadata, expectedWkid) {
  const reference = metadata.extent?.spatialReference;
  if ((reference?.latestWkid ?? reference?.wkid) !== expectedWkid) {
    throw new Error('Unexpected source CRS; review before downloading');
  }
  return reference;
}

export function assertPolicyText(policyBuffer, source) {
  const expectedStatement = source.licenseStatement ?? defaultPolicyStatement;
  if (!policyBuffer.toString().includes(expectedStatement)) {
    throw new Error('Source public-domain terms changed; review before downloading');
  }
}
