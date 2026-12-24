// Keeps a virtual monitor alive while no physical one is attached, because Sidecar
// closes itself when it would be the only display. Mirrors it to the iPad so that
// there is no invisible desktop. Uses the private CGVirtualDisplay classes.
// Usage: vdisplay [list | state | --force SECONDS [--nomirror]]
#import <Foundation/Foundation.h>
#import <AppKit/AppKit.h>
#import <CoreGraphics/CoreGraphics.h>
@interface CGVirtualDisplayMode : NSObject
- (instancetype)initWithWidth:(unsigned)w height:(unsigned)h refreshRate:(double)r;
@end
@interface CGVirtualDisplaySettings : NSObject
@property unsigned hiDPI;
@property(retain) NSArray *modes;
@end
@interface CGVirtualDisplayDescriptor : NSObject
@property(retain) NSString *name;
@property unsigned maxPixelsWide, maxPixelsHigh, productID, vendorID, serialNum;
@property CGSize sizeInMillimeters;
@property(retain) dispatch_queue_t queue;
@end
@interface CGVirtualDisplay : NSObject
- (instancetype)initWithDescriptor:(CGVirtualDisplayDescriptor *)d;
- (BOOL)applySettings:(CGVirtualDisplaySettings *)s;
@property(readonly) unsigned displayID;
@end
enum { VEND = 0x1EAF, PROD = 0x1BAD, APPLE = 0x6161706c, UNKN = 0x756e6b6e };
static CGVirtualDisplay *vd;
static NSString *enabledFlag; // written by `ipad-display on`
static BOOL noMirror;          // flips each time Sidecar closes right after connecting
static CGDirectDisplayID seenIpad;
static NSDate *seenAt;
static void changed(CGDirectDisplayID d, CGDisplayChangeSummaryFlags f, void *u) {
  if ((f & kCGDisplayAddFlag) && CGDisplayVendorNumber(d) == 0x6161706c) { seenIpad = d; seenAt = [NSDate date]; }
  if ((f & kCGDisplayRemoveFlag) && d == seenIpad) {
    if (vd && -seenAt.timeIntervalSinceNow < 8) {
      noMirror = !noMirror; vd = nil;
      NSLog(@"iPad dropped right after connecting, next try: %s", noMirror ? "iPad as main screen" : "mirroring");
    }
    seenIpad = 0;
  }
}
static void scan(int *real, CGDirectDisplayID *ipad, BOOL print) {
  CGDirectDisplayID d[16]; uint32_t n = 0; *real = 0; *ipad = 0;
  CGGetOnlineDisplayList(16, d, &n);
  for (uint32_t i = 0; i < n; i++) {
    uint32_t v = CGDisplayVendorNumber(d[i]), m = CGDisplayModelNumber(d[i]);
    if (v == APPLE) *ipad = d[i];
    else if (v != UNKN && v != 0 && !(v == VEND && m == PROD)) (*real)++;
    if (print) { CGRect b = CGDisplayBounds(d[i]);
      printf("id %u vendor %x model %x main %d mirrors %u at %.0f,%.0f size %.0fx%.0f\n", d[i], v, m,
        CGDisplayIsMain(d[i]), CGDisplayMirrorsDisplay(d[i]), b.origin.x, b.origin.y, b.size.width, b.size.height); }
  }
}
static void create(void) {
  CGVirtualDisplayDescriptor *x = [NSClassFromString(@"CGVirtualDisplayDescriptor") new];
  x.name = @"Headless"; x.maxPixelsWide = 1920; x.maxPixelsHigh = 1080;
  x.sizeInMillimeters = CGSizeMake(530, 300);
  x.vendorID = VEND; x.productID = PROD; x.serialNum = noMirror ? 2 : 1; x.queue = dispatch_get_main_queue();
  CGVirtualDisplay *v = [[NSClassFromString(@"CGVirtualDisplay") alloc] initWithDescriptor:x];
  CGVirtualDisplaySettings *s = [NSClassFromString(@"CGVirtualDisplaySettings") new];
  s.hiDPI = 0;
  s.modes = @[[[NSClassFromString(@"CGVirtualDisplayMode") alloc] initWithWidth:1920 height:1080 refreshRate:60]];
  if (v && [v applySettings:s]) { vd = v; NSLog(@"virtual display %u created", v.displayID); }
  else NSLog(@"could not create virtual display");
}
static void arrange(CGDirectDisplayID ipad) {
  CGRect b = CGDisplayBounds(ipad);
  if (noMirror ? (b.origin.x == 0 && b.origin.y == 0) : CGDisplayMirrorsDisplay(vd.displayID) == ipad) return;
  CGDisplayConfigRef c; if (CGBeginDisplayConfiguration(&c)) return;
  if (noMirror) { // iPad becomes the main screen, everything else goes to its right
    CGDirectDisplayID d[16]; uint32_t n = 0; CGGetOnlineDisplayList(16, d, &n);
    int32_t x = (int32_t)b.size.width;
    CGConfigureDisplayMirrorOfDisplay(c, vd.displayID, kCGNullDirectDisplay);
    CGConfigureDisplayOrigin(c, ipad, 0, 0);
    for (uint32_t k = 0; k < n; k++) if (d[k] != ipad) {
      CGConfigureDisplayOrigin(c, d[k], x, 0); x += (int32_t)CGDisplayBounds(d[k]).size.width; }
  } else CGConfigureDisplayMirrorOfDisplay(c, vd.displayID, ipad);
  int e = CGCompleteDisplayConfiguration(c, kCGConfigureForAppOnly);
  NSLog(@"%s iPad %u: error %d", noMirror ? "main screen ->" : "mirror virtual ->", ipad, e);
}
int main(int argc, char **argv) { @autoreleasepool {
  [NSApplication sharedApplication]; [NSApp setActivationPolicy:NSApplicationActivationPolicyProhibited];
  int real; CGDirectDisplayID ipad;
  if (argc > 1 && !strcmp(argv[1], "list")) { scan(&real, &ipad, YES); return 0; }
  if (argc > 1 && !strcmp(argv[1], "state")) { scan(&real, &ipad, NO); printf("ipad=%d monitor=%d\n", ipad != 0, real > 0); return 0; }
  enabledFlag = [NSHomeDirectory() stringByAppendingPathComponent:@".local/state/ipad-display/enabled"];
  BOOL force = argc > 2 && !strcmp(argv[1], "--force");
  if (force) dispatch_after(dispatch_time(0, atoi(argv[2]) * NSEC_PER_SEC), dispatch_get_main_queue(), ^{ exit(0); });
  noMirror = argc > 3 && !strcmp(argv[3], "--nomirror");
  void (^tick)(void) = ^{ @autoreleasepool {
    int r; CGDirectDisplayID ip; scan(&r, &ip, NO);
    if (!force && ![NSFileManager.defaultManager fileExistsAtPath:enabledFlag]) {
      if (vd) { NSLog(@"turned off, removing virtual display"); vd = nil; } return; }
    if (r && !force) { if (vd) { NSLog(@"monitor attached, removing virtual display"); vd = nil; } return; }
    if (!vd) { create(); return; }
    if (ip) arrange(ip);
  } };
  CGDisplayRegisterReconfigurationCallback(changed, NULL);
  tick();
  [NSTimer scheduledTimerWithTimeInterval:2 repeats:YES block:^(NSTimer *t) { tick(); }];
  [NSApp run];
} }
