// Wi-Fi for the simulator. There is no radio in the Playground: a scan returns a fixed set of
// example networks (every name starts with "Example"), with signal strengths that wander a
// little from scan to scan. Joining a network isn't simulated, so begin() never connects.
// The calls and types match arduino-esp32's WiFi (and, where they differ, ESP8266WiFi's).
#pragma once
#include "Arduino.h"
#include "WString.h"

typedef enum { WIFI_OFF = 0, WIFI_STA = 1, WIFI_AP = 2, WIFI_AP_STA = 3 } wifi_mode_t;

typedef enum {
  WIFI_AUTH_OPEN = 0,
  WIFI_AUTH_WEP,
  WIFI_AUTH_WPA_PSK,
  WIFI_AUTH_WPA2_PSK,
  WIFI_AUTH_WPA_WPA2_PSK,
  WIFI_AUTH_WPA2_ENTERPRISE,
  WIFI_AUTH_WPA3_PSK,
  WIFI_AUTH_WPA2_WPA3_PSK,
} wifi_auth_mode_t;

typedef enum {
  WL_IDLE_STATUS = 0,
  WL_NO_SSID_AVAIL = 1,
  WL_SCAN_COMPLETED = 2,
  WL_CONNECTED = 3,
  WL_CONNECT_FAILED = 4,
  WL_CONNECTION_LOST = 5,
  WL_DISCONNECTED = 6,
} wl_status_t;

#define WIFI_SCAN_RUNNING (-1)
#define WIFI_SCAN_FAILED (-2)

#if defined(ARDUINO_ARCH_ESP8266)
// ESP8266WiFi reports encryption with these codes instead.
enum { ENC_TYPE_WEP = 5, ENC_TYPE_TKIP = 2, ENC_TYPE_CCMP = 4, ENC_TYPE_NONE = 7, ENC_TYPE_AUTO = 8 };
typedef uint8_t wifi_encryption_t;
#else
typedef wifi_auth_mode_t wifi_encryption_t;
#endif

class WiFiClass {
 public:
  bool mode(wifi_mode_t mode) {
    mode_ = mode;
    return true;
  }
  wifi_mode_t getMode() const { return mode_; }
  bool disconnect(bool = false, bool = false) { return true; }
  // Joining isn't simulated: the board never connects.
  wl_status_t begin(const char*, const char* = nullptr, int32_t = 0, const uint8_t* = nullptr, bool = true) {
    return WL_DISCONNECTED;
  }
  wl_status_t status() const { return WL_DISCONNECTED; }
  bool isConnected() const { return false; }
  bool setHostname(const char*) { return true; }

  int16_t scanNetworks(bool async = false, bool showHidden = false, bool passive = false,
                       uint32_t maxMsPerChannel = 300, uint8_t channel = 0, const char* ssid = nullptr,
                       const uint8_t* bssid = nullptr);
  int16_t scanComplete() const { return found_; }
  void scanDelete() { found_ = WIFI_SCAN_FAILED; }
  String SSID(uint8_t index) const;
  int32_t RSSI(uint8_t index) const;
  wifi_encryption_t encryptionType(uint8_t index) const;
  int32_t channel(uint8_t index) const;
  // While not connected, the connected network's details are empty.
  String SSID() const { return String(); }
  int8_t RSSI() const { return 0; }
  String macAddress() const { return String("02:00:00:00:00:01"); }

 private:
  wifi_mode_t mode_ = WIFI_OFF;
  int16_t found_ = WIFI_SCAN_FAILED;
  uint8_t order_[16] = {};
  int32_t rssi_[16] = {};
};

extern WiFiClass WiFi;
