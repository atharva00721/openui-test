#pragma once
#include <spectre/panel.hpp>
#include <string>

namespace spectre {
// Convenience adapter for newline records. Host handles byte transport and
// input separately; this adapter never owns a socket or reads process stdin.
class LineBridge {
public:
  explicit LineBridge(Panel& panel) noexcept : panel_(panel) {}
  Result line(std::string_view line);
  void cancel() { pending_.clear(); collecting_=false; }
private:
  Panel& panel_;
  Generation token_=0;
  std::string pending_;
  bool collecting_=false;
  Result start(Start mode);
};
} // namespace spectre
