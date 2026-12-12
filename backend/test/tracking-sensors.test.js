import test from 'node:test';
import assert from 'node:assert/strict';

import { __setTechnicianStockCache, __setTrackingCache, getDeviceTelemetry, readSensors, toDevice } from '../src/modules/tracking/tracking.service.js';

const sensor = (type, name, value, val) => ({ type, name, value, val });

test('ignition and charging sensors drive the ignition and battery readings', () => {
  const device = toDevice({
    id: 1, name: 'ABA-6146', imei: '123456789012345', lat: 24.86, lng: 67.0, time: '2026-12-01 11:58:00',
    sensors: [
      sensor('ignition', 'Ignition', 'Off', 0),
      sensor('charging', 'Charging', 'Off', 0),
      sensor('battery', 'Internal Batt', '0 %'),
      sensor('odometer', 'Odometer', '0'),
    ],
  });
  assert.equal(device.ignitionOn, false);
  assert.equal(device.batteryConnected, false);
  assert.equal(device.internalBatteryPercent, 0);
  assert.equal(device.latitude, 24.86);
  assert.ok(device.sensors.length >= 4);
});

test('charging ON and ignition ON read as connected and on, including wording-only values', () => {
  const sensors = readSensors({ sensors: [sensor('ignition', 'Ignition', '<b>On</b>'), sensor('charging', 'Charging', 'On')] });
  assert.equal(sensors.ignitionOn, true);
  assert.equal(sensors.mainBatteryConnected, true);
});

test('external volts decide the battery when there is no charging sensor', () => {
  assert.equal(readSensors({ sensors: [sensor('external_voltage', 'External Volts', '0 V')] }).mainBatteryConnected, false);
  assert.equal(readSensors({ sensors: [sensor('external_voltage', 'External Volts', '12.4 V')] }).mainBatteryConnected, true);
  assert.equal(readSensors({ sensors: [sensor('x', 'Internal Batt', '80 %')] }).mainBatteryConnected, null);
});

test('a 0,0 position is no position, and missing sensors stay null', () => {
  const device = toDevice({ id: 2, name: 'X', imei: '999999999999999', lat: 0, lng: 0 });
  assert.equal(device.latitude, null);
  assert.equal(device.longitude, null);
  assert.equal(device.ignitionOn, null);
  assert.equal(device.batteryConnected, null);
});

test('without a sensors list the tracker\'s raw attributes are read, and every field is listed', () => {
  const device = toDevice({
    id: 3, name: 'JT-4805', imei: '111111111111111', lat: 24.9, lng: 67.1, online: 'ack',
    device_data: { traccar: { other: '<info><ignition>true</ignition><charge>true</charge><battery>3.9</battery></info>' } },
  });
  assert.equal(device.ignitionOn, true);
  assert.equal(device.batteryConnected, true);
  assert.ok(device.sensors.some((row) => row.name === 'ignition' && row.value === 'true'));
  assert.ok(device.sensors.some((row) => row.name === 'online'));
});

test('a teltonika io239 and low external voltage read as ignition on, battery cut', () => {
  const device = toDevice({ id: 4, name: 'X', imei: '222222222222222', device_data: { traccar: { other: '{"io239":"1","io66":"0"}' } } });
  assert.equal(device.ignitionOn, true);
  assert.equal(device.batteryConnected, false);
});

test('when a device is in both portals the most recent report is used', () => {
  const stale = toDevice({ id: 5, name: 'A', imei: '333333333333333', lat: 24.9, lng: 67.1, time: '2026-12-02 10:37:00', sensors: [sensor('ignition', 'Ignition', 'Off', 0)] });
  const live = toDevice({ id: 6, name: 'A', imei: '333333333333333', lat: 24.9, lng: 67.1, time: '2026-12-02 10:48:00', sensors: [sensor('ignition', 'Ignition', 'On', 1)] });
  __setTrackingCache([stale]);
  __setTechnicianStockCache([live]);
  assert.equal(getDeviceTelemetry('333333333333333').ignitionOn, true);
  __setTrackingCache([live]);
  __setTechnicianStockCache([stale]);
  assert.equal(getDeviceTelemetry('333333333333333').ignitionOn, true);
});

test('an IMEI typed without its check digit still finds the portal device (and the other way round)', async () => {
  const { statusFor } = await import('../src/modules/tracking/tracking.service.js');
  const now = Date.now();
  const portal = toDevice({ id: 7, name: 'CAM-751', imei: '354735371775540', lat: 24.9, lng: 67.1, time: '2026-12-12 12:10:11', sensors: [] });
  __setTrackingCache([portal]);
  assert.notEqual(statusFor('CAM-751', '35473537177554', now).status, 'not_tracked'); // 14 digits in the Hub
  assert.notEqual(statusFor('CAM-751', '354735371775540', now).status, 'not_tracked'); // exact
  assert.equal(statusFor('CAM-751', '35473537177555', now).status, 'not_tracked'); // a different device
  assert.equal(getDeviceTelemetry('35473537177554').found, true);

  __setTrackingCache([toDevice({ id: 8, name: 'X', imei: '35473537177554', lat: 1, lng: 1, time: '2026-12-12 12:10:11', sensors: [] })]);
  assert.notEqual(statusFor('X', '354735371775540', now).status, 'not_tracked'); // 15 digits in the Hub, 14 on the portal
});
