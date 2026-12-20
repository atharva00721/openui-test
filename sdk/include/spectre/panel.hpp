#pragma once

#include <array>
#include <cstddef>
#include <cstdint>
#include <string_view>

struct _lv_obj_t;
typedef struct _lv_obj_t lv_obj_t;

namespace spectre {
inline constexpr unsigned version_major=0, version_minor=1, version_patch=0;
inline constexpr std::uint16_t wire_version=1;
inline constexpr std::size_t max_frame_bytes=8192, max_records=80, max_identity_bytes=64;
inline constexpr int width=480, height=360;
inline constexpr int mono_width=128, mono_height=64;
using Generation=std::uint64_t;
struct Viewport {int width=spectre::width,height=spectre::height;};

enum class TypeScale : std::uint8_t { Classic, Editorial };
enum class HistoryStyle : std::uint8_t { Bars, Line };

// Host-only RGB24 design tokens. Incoming documents cannot choose a palette.
// The default reproduces the original Spectre appearance.
struct Theme {
  std::uint32_t surface=0x101723, card=0x1c2837, border=0x344659;
  std::uint32_t heading=0xecf4fb, text=0xeaf2f8, muted=0x9eb2c6, label=0xa8bdd1;
  std::uint32_t status=0x92a4b8, failure=0xff9a84;
  std::uint32_t accent=0x7deac7, on_accent=0x101723, history=0x7deac7, inactive=0x2c3c4d;
  TypeScale type=TypeScale::Classic;
  HistoryStyle history_style=HistoryStyle::Bars;
  std::uint8_t card_radius=10;
};

enum class Error : std::uint8_t {
  Ok, Allocation, AlreadyAttached, NotAttached, InvalidIdentity, WrongRetry,
  StaleGeneration, StreamClosed, UnsupportedVersion, InvalidFrame, Limit, InvalidViewport, InvalidTheme,
  Busy, NotFinal, NotReadOnly
};

struct Result {
  Error code=Error::Ok;
  const char* detail="";
  unsigned line=0;  // 1-based, or 0 when no record is at fault
  explicit operator bool() const noexcept { return code==Error::Ok; }
};

enum class Start : std::uint8_t { Fresh, Retry };
enum class Phase : std::uint8_t { Idle, Receiving, Ready, Interrupted };

struct FrameV1 {
  std::string_view records;  // complete BEGIN...END snapshot, not an IO chunk
  std::uint16_t version=wire_version;
};

struct State {
  Phase phase=Phase::Idle;
  int level=-1, applied=-1;
  std::uint32_t commits=0;
  bool touched=false;
  std::array<int,5> geometry{{-1,-1,-1,-1,-1}}; // track left/right/y, Apply center x/y
};

struct Action {
  Generation generation;
  // The string views are valid only during the callback.
  std::string_view document_id, control_id, action_id;
  int value;
};
using ActionCallback=void(*)(void*, const Action&);

// Caller owns LVGL initialization, parent, input, display and tick. Confine
// calls to the same thread/serialized LVGL context. No callback re-entry.
class Panel final {
public:
  Panel() noexcept=default;
  ~Panel();
  Panel(const Panel&)=delete;
  Panel& operator=(const Panel&)=delete;
  Panel(Panel&&)=delete;
  Panel& operator=(Panel&&)=delete;
  Result attach(lv_obj_t* parent);
  // Coordinates are LVGL display coordinates. The surface is not scaled.
  Result attach(lv_obj_t* parent,Viewport viewport);
  void detach() noexcept;
  // Visual-only; defer repaint until any active pointer gesture is released.
  // Attach first. The host supplies a contrast-checked palette.
  Result set_theme(Theme theme);
  void on_action(ActionCallback callback,void* context=nullptr) noexcept;
  Result begin(std::string_view document_id, Start mode, Generation& token);
  Result submit(Generation token, FrameV1 frame);
  // Validate and replace in one UI-context call. On failure no state, visuals,
  // local edits or active generation change. Only final, read-only frames.
  Result replace_read_only(std::string_view document_id,FrameV1 frame,Generation& token);
  Result interrupt(Generation token);
  // true before dispatching a pointer press; false AFTER dispatching release.
  void pointer_active(bool down);
  State state() const noexcept;
private:
  struct Impl;
  Impl* impl_=nullptr;
  Generation generation_=0;
  ActionCallback callback_=nullptr;
  void* context_=nullptr;
};

} // namespace spectre
