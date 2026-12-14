#include "comm/base.h"

#include <spdlog/spdlog.h>

#include <algorithm>
#include <array>
#include <cctype>
#include <cstdio>
#include <filesystem>
#include <fstream>
#include <nlohmann/json.hpp>
#include <optional>
#include <regex>
#include <string>
#include <vector>

#include "core/util.h"

#ifdef _WIN32
// clang-format off
// Include order is significant on Windows: <winsock2.h> must precede <windows.h>
// (which otherwise pulls in the conflicting winsock v1), and <iphlpapi.h> needs
// the winsock2 types. clang-format would otherwise sort these alphabetically and
// break the build, so the ordering is pinned here.
#include <winsock2.h>
#include <ws2tcpip.h>
#include <windows.h>
#include <iphlpapi.h>
// clang-format on

#include <iomanip>
#include <sstream>
#pragma comment(lib, "IPHLPAPI.lib")
#elif defined(__APPLE__)
#include <ifaddrs.h>
#include <net/if.h>
#include <net/if_dl.h>
#include <net/if_types.h>
#include <netinet/in.h>
#include <soem/soem.h>
#include <sys/socket.h>
#include <unistd.h>

#include <cstring>
#else
#include <linux/if.h>
#include <netinet/in.h>
#include <soem/soem.h>
#include <sys/ioctl.h>
#include <sys/socket.h>
#include <unistd.h>

#include <cstring>
#endif

namespace mm::comm {

bool isWiredLinuxAdapter(const std::filesystem::path& sysfsDirectory) {
  std::ifstream typeFile(sysfsDirectory / "type");
  int type = 0;
  if (!(typeFile >> type) || type != 1) {
    return false;
  }
  std::error_code ec;
  return std::filesystem::exists(sysfsDirectory / "device", ec) &&
         !std::filesystem::exists(sysfsDirectory / "wireless", ec) &&
         !std::filesystem::exists(sysfsDirectory / "phy80211", ec);
}

void to_json(nlohmann::json& j, const NetworkAdapter& a) {
  j = nlohmann::json{
      {"macLinux", a.macLinux},       {"macWindows", a.macWindows}, {"name", a.name},
      {"description", a.description}, {"wired", a.wired},
  };
}

#ifdef _WIN32
namespace {

/// Converts a Win32 wide string to UTF-8, empty on null/empty input or on conversion failure.
///
/// GetAdaptersAddresses hands back PWCHAR fields while NetworkAdapter — and the JSON built from it
/// — is std::string throughout. The count returned by the sizing call includes the terminator,
/// which the string must not, hence the -1.
std::string toUtf8(const wchar_t* wide) {
  if (wide == nullptr || wide[0] == L'\0') {
    return {};
  }
  const int bytes = WideCharToMultiByte(CP_UTF8, 0, wide, -1, nullptr, 0, nullptr, nullptr);
  if (bytes <= 1) {
    return {};
  }
  std::string utf8(static_cast<size_t>(bytes - 1), '\0');
  WideCharToMultiByte(CP_UTF8, 0, wide, -1, utf8.data(), bytes, nullptr, nullptr);
  return utf8;
}

}  // namespace
#endif

bool isMacAddress(const std::string& s) {
  // Six hex octets separated by a single, consistent delimiter: the first separator is captured and
  // the backreference (\1) forces the remaining four to match it, so mixed colon/dash forms
  // (e.g. "AA:BB-CC:...") are rejected. Built once (static): std::regex construction is expensive.
  static const std::regex kMacRe{R"(^[0-9A-Fa-f]{2}([:-])(?:[0-9A-Fa-f]{2}\1){4}[0-9A-Fa-f]{2}$)"};
  return std::regex_match(s, kMacRe);
}

std::string normalizeMac(const std::string& raw, char sep) {
  std::string result;
  result.reserve(17);
  for (size_t i = 0; i < 6; ++i) {
    if (i > 0) {
      result += sep;
    }
    result += static_cast<char>(std::toupper(static_cast<unsigned char>(raw[i * 3])));
    result += static_cast<char>(std::toupper(static_cast<unsigned char>(raw[i * 3 + 1])));
  }
  return result;
}

std::optional<std::array<uint8_t, 6>> parseMac(const std::string& s) {
  if (!isMacAddress(s)) {
    return std::nullopt;
  }
  std::array<uint8_t, 6> bytes{};
  for (size_t i = 0; i < bytes.size(); ++i) {
    const auto octet = mm::core::parseHexOrDec<uint8_t>("0x" + s.substr(i * 3, 2));
    if (!octet) {
      return std::nullopt;
    }
    bytes[i] = *octet;
  }
  return bytes;
}

std::vector<NetworkAdapter> enumerateNetworkAdapters() {
  std::vector<NetworkAdapter> networkAdapters;
#ifdef _WIN32
  {
    ULONG ulFlags = GAA_FLAG_INCLUDE_ALL_COMPARTMENTS;
    ULONG ulFamily = AF_UNSPEC;
    PIP_ADAPTER_ADDRESSES pCurrAddresses = nullptr;
    PIP_ADAPTER_ADDRESSES pAddresses = nullptr;
    DWORD dwRetVal = 0;
    ULONG ulBufLen = sizeof(IP_ADAPTER_ADDRESSES);
    HANDLE hHeap = GetProcessHeap();

    pAddresses = reinterpret_cast<PIP_ADAPTER_ADDRESSES>(HeapAlloc(hHeap, 0x00, ulBufLen));
    if (pAddresses == nullptr) {
      return networkAdapters;
    }

    dwRetVal = GetAdaptersAddresses(ulFamily, ulFlags, nullptr, pAddresses, &ulBufLen);
    if (dwRetVal == ERROR_BUFFER_OVERFLOW) {
      HeapFree(hHeap, 0x00, pAddresses);
      pAddresses = reinterpret_cast<PIP_ADAPTER_ADDRESSES>(HeapAlloc(hHeap, 0x00, ulBufLen));
    }

    if (pAddresses == nullptr) {
      return networkAdapters;
    }

    dwRetVal = GetAdaptersAddresses(ulFamily, ulFlags, nullptr, pAddresses, &ulBufLen);
    if (dwRetVal == NO_ERROR) {
      pCurrAddresses = pAddresses;
      while (pCurrAddresses) {
        std::stringstream ss;
        ss << std::hex << std::uppercase;
        constexpr int kMacLen = 6;
        for (int i = 0; i < kMacLen; i++) {
          ss << std::setw(2) << std::setfill('0')
             << static_cast<int>(pCurrAddresses->PhysicalAddress[i]);
          if (i < kMacLen - 1) {
            ss << ":";
          }
        }
        std::string mac = ss.str();
        std::string name = "\\Device\\NPF_" + std::string(pCurrAddresses->AdapterName);
        // Description, not FriendlyName: the former names the hardware ("Realtek USB GbE Family
        // Controller"), which is what identifies a network adapter in a fault report, while the
        // latter is whatever the user called the connection ("Ethernet 2").
        // Ethernet and a hardware interface: Wi-Fi, loopback and tunnels have another IfType, and a
        // virtual Ethernet adapter, such as one of Hyper-V or a VPN, is not a hardware interface.
        bool wired = false;
        if (pCurrAddresses->IfType == IF_TYPE_ETHERNET_CSMACD) {
          MIB_IF_ROW2 row{};
          row.InterfaceLuid = pCurrAddresses->Luid;
          wired = GetIfEntry2(&row) == NO_ERROR &&
                  row.InterfaceAndOperStatusFlags.HardwareInterface != FALSE;
        }
        networkAdapters.push_back({.macLinux = mac,
                                   .macWindows = normalizeMac(mac, '-'),
                                   .name = name,
                                   .description = toUtf8(pCurrAddresses->Description),
                                   .wired = wired});
        pCurrAddresses = pCurrAddresses->Next;
      }
    }

    if (pAddresses) {
      HeapFree(hHeap, 0x00, pAddresses);
    }
  }
#elif defined(__APPLE__)
  // macOS has no SIOCGIFHWADDR; link-layer (MAC) addresses come from
  // getifaddrs() via the AF_LINK / sockaddr_dl entries.
  struct ifaddrs* ifaddr = nullptr;
  if (getifaddrs(&ifaddr) == 0) {
    for (const struct ifaddrs* ifa = ifaddr; ifa != nullptr; ifa = ifa->ifa_next) {
      if (ifa->ifa_addr == nullptr || ifa->ifa_addr->sa_family != AF_LINK) {
        continue;
      }
      const auto* sdl = reinterpret_cast<const struct sockaddr_dl*>(ifa->ifa_addr);
      if (sdl->sdl_alen != 6) {
        continue;
      }
      const auto* hw = reinterpret_cast<const unsigned char*>(LLADDR(sdl));
      char mac[18];
      snprintf(mac, sizeof(mac), "%02X:%02X:%02X:%02X:%02X:%02X", hw[0], hw[1], hw[2], hw[3], hw[4],
               hw[5]);
      // No description: the interface name is the identification here (see NetworkAdapter).
      // Wi-Fi reports IFT_ETHER too, and telling it apart needs SystemConfiguration, so it counts
      // as wired here. A bridge has IFT_BRIDGE.
      networkAdapters.push_back({.macLinux = mac,
                                 .macWindows = normalizeMac(mac, '-'),
                                 .name = ifa->ifa_name,
                                 .description = {},
                                 .wired = sdl->sdl_type == IFT_ETHER});
    }
    freeifaddrs(ifaddr);
  }
#else
  ec_adaptert* adaptersHead = ec_find_adapters();
  ec_adaptert* adapter = adaptersHead;
  while (adapter != nullptr) {
    int fd = socket(PF_INET, SOCK_DGRAM, IPPROTO_IP);
    if (fd < 0) {
      adapter = adapter->next;
      continue;
    }

    struct ifreq ifr{};
    memcpy(ifr.ifr_name, adapter->name, sizeof(ifr.ifr_name) - 1);

    if (ioctl(fd, SIOCGIFHWADDR, &ifr) < 0) {
      close(fd);
      adapter = adapter->next;
      continue;
    }
    close(fd);

    char mac[18];
    const auto* hw = reinterpret_cast<const unsigned char*>(ifr.ifr_hwaddr.sa_data);
    snprintf(mac, sizeof(mac), "%02X:%02X:%02X:%02X:%02X:%02X", hw[0], hw[1], hw[2], hw[3], hw[4],
             hw[5]);
    // SOEM fills adapter->desc with the interface name on Linux, so it would only repeat `name`.
    networkAdapters.push_back(
        {.macLinux = mac,
         .macWindows = normalizeMac(mac, '-'),
         .name = adapter->name,
         .description = {},
         .wired = isWiredLinuxAdapter(std::filesystem::path("/sys/class/net") / adapter->name)});

    adapter = adapter->next;
  }
  ec_free_adapters(adaptersHead);
#endif
  return networkAdapters;
}

std::expected<NetworkAdapter, std::string> resolveNetworkAdapter(const std::string& input) {
  auto networkAdapters = enumerateNetworkAdapters();

  if (isMacAddress(input)) {
    std::string macLinux = normalizeMac(input, ':');
    auto it = std::find_if(networkAdapters.begin(), networkAdapters.end(),
                           [&](const NetworkAdapter& a) { return a.macLinux == macLinux; });
    if (it == networkAdapters.end()) {
      return std::unexpected("no network adapter found with MAC " + macLinux);
    }
    return *it;
  }

  // Reverse lookup by interface name.
  auto it = std::find_if(networkAdapters.begin(), networkAdapters.end(),
                         [&](const NetworkAdapter& a) { return a.name == input; });
  if (it == networkAdapters.end()) {
    return std::unexpected("network adapter '" + input + "' not found");
  }
  return *it;
}

}  // namespace mm::comm
