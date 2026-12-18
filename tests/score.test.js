"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const {spring,bass,governor}=require("../score.js");

test("spring is normalized and has restrained physical overshoot",()=>{
  const keys=spring().slice(7,-1).split(",").map(Number);
  assert.equal(keys[0],0);
  assert.equal(keys.at(-1),1);
  assert.ok(Math.max(...keys)>1 && Math.max(...keys)<1.035);
  assert.ok(Math.min(...keys)>=0);
});
test("35–145 Hz controls energy; silence, midrange and missing FFT stay neutral",()=>{
  for(const sampleRate of [44100,48000,96000]){
    const band=bass(), fft=new Uint8Array(1024);
    assert.equal(band.read(12,fft,sampleRate,2048),0);
    fft.fill(255,60,150);
    assert.equal(band.read(28,fft,sampleRate,2048),0);
    fft.fill(225,2,7);
    assert.ok(band.read(43,fft,sampleRate,2048)>.92);
    assert.equal(band.read(68,null,sampleRate,2048),0);
    assert.equal(band.read(75,fft,0,2048),0);
  }
});
test("energy follows real elapsed time at 60–240 Hz and decays after silence",()=>{
  const peaks=[60,120,144,165,240].map(hz=>{
    const band=bass(), fft=new Uint8Array(1024);
    fft.fill(255,2,7);
    assert.equal(band.read(0,fft,44100,2048),1);
    fft.fill(0);
    for(let i=1;i<Math.floor(hz*.3);i++)band.read(i*1000/hz,fft,44100,2048);
    const value=band.read(300,fft,44100,2048);
    assert.ok(value>.08 && value<.18);
    assert.equal(band.read(900,fft,44100,2048),0);
    return value;
  });
  assert.ok(Math.max(...peaks)-Math.min(...peaks)<1e-8);
});
test("frame governor tolerates single stalls, recovers only after sustained headroom",()=>{
  const meter=governor();
  let time=0;
  const samples=(hz,seconds)=>{
    let saver;
    for(let i=0;i<Math.ceil(hz*seconds);i++)saver=meter.observe(time+=1000/hz);
    return saver;
  };
  for(const hz of [60,120,144,165,240])assert.equal(samples(hz,2.2),false);
  assert.equal(meter.observe(time+=800),false);
  assert.equal(samples(27,.95),false);
  assert.equal(samples(27,1.3),true);
  assert.equal(samples(60,2.5),true);
  assert.equal(samples(60,3),false);
});
