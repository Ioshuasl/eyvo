/**
 * Synthetic payloads in the shape built by xDrip+ NightscoutUploader
 * (populateV1APIBGEntry, populateV1APIMeterReadingEntry and
 * populateV1APICalibrationEntry). No real patient data.
 */
export function sgvEntry(date: number, sgv = 120, direction = "Flat") {
  return {
    device: "xDrip-DexcomG6",
    date,
    dateString: new Date(date).toISOString().replace("Z", "+0000"),
    sgv,
    delta: 1.5,
    direction,
    type: "sgv",
    filtered: 120000,
    unfiltered: 121000,
    rssi: 100,
    noise: 1,
    sysTime: new Date(date).toISOString().replace("Z", "+0000"),
  };
}

export function meterEntry(date: number) {
  return { device: "xDrip-DexcomG6", type: "mbg", date, mbg: 118 };
}

export function calibrationEntry(date: number) {
  return {
    device: "xDrip-DexcomG6",
    type: "cal",
    date,
    slope: 1000,
    intercept: 0,
    scale: 1,
  };
}
