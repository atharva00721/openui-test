LVGL := .deps/lvgl
SDK_SRC := sdk/src/panel.cpp sdk/src/bridge.cpp
SDK_HDR := sdk/include/spectre/panel.hpp sdk/include/spectre/bridge.hpp sdk/hosts/framebuffer.hpp
CFLAGS := -O2 -DLV_CONF_INCLUDE_SIMPLE -I. -I$(LVGL)
SRC = $(shell find $(LVGL)/src -name '*.c')
OBJ = $(patsubst $(LVGL)/src/%,.build/lvgl/%,$(SRC:.c=.o))
.PHONY: all deps clean
all: .build/panel
deps:
	@if [ ! -e $(LVGL) ]; then \
	  git init --quiet $(LVGL) && \
	  git -C $(LVGL) remote add origin https://github.com/lvgl/lvgl.git && \
	  git -C $(LVGL) fetch --depth 1 --no-tags origin c016f72d4c125098287be5e83c0f1abed4706ee5 && \
	  git -C $(LVGL) checkout --quiet --detach FETCH_HEAD; \
	fi
	@test "$$(git -C $(LVGL) rev-parse HEAD)" = c016f72d4c125098287be5e83c0f1abed4706ee5 || \
	  (echo 'Expected LVGL c016f72d4c125098287be5e83c0f1abed4706ee5; use a fresh extraction.' >&2; exit 1)
	@git -C $(LVGL) diff --quiet HEAD -- || \
	  (echo 'LVGL contains changes; use a fresh extraction.' >&2; exit 1)
.build/lvgl/%.o: $(LVGL)/src/%.c lv_conf.h
	@mkdir -p $(@D)
	$(CC) $(CFLAGS) -c $< -o $@
.build/panel: panel.cpp $(SDK_SRC) $(SDK_HDR) lv_conf.h $(OBJ)
	@test -f $(LVGL)/lvgl.h || (echo 'Run make deps first'; exit 1)
	@mkdir -p $(@D)
	$(CXX) -std=c++17 $(CFLAGS) -Isdk/include panel.cpp $(SDK_SRC) $(OBJ) -lm -o $@
clean:
	rm -rf .build
