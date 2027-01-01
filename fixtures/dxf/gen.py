"""Smyšlený dům 8 × 6 m pro testy importu DXF (ezdxf 1.4, MIT): python gen.py ve složce fixtures/dxf."""
import ezdxf
from ezdxf.enums import TextEntityAlignment as A
# dum 8 x 6 m, obvod 300 mm, pricka 125 mm, dvere d, okna; jednotky podle argumentu
def make(ver, unit, k, out, style):
    d=ezdxf.new(ver, setup=True, units={'mm':4,'m':6}[unit]); m=d.modelspace()
    d.encoding='cp1250'
    for n,c,w in (('STĚNY_OBVODOVÉ',7,50),('PŘÍČKY',1,35),('DVEŘE',3,18),('OKNA',5,18),('ŠRAFY STĚN',8,13),('KÓTY',2,13),('POPIS MÍSTNOSTÍ',7,18)):
        d.layers.add(n,color=c,lineweight=w)
    off=d.layers.add('VYPNUTÁ',color=1); off.off()
    ox,oy=(1000*k*1000,2000*k*1000)
    P=lambda x,y:(ox+x*k,oy+y*k)
    def pl(pts,l,close=False): m.add_lwpolyline([P(*p) for p in pts],close=close,dxfattribs={'layer':l})
    W='STĚNY_OBVODOVÉ'
    # vnejsi lic: dvere dole 2000-2900, okno nahore 4500-6000
    pl([(2000,0),(0,0),(0,6000),(4500,6000),(4500,5700),(300,5700),(300,300),(2000,300)],W,True)
    pl([(2900,0),(8000,0),(8000,6000),(6000,6000),(6000,5700),(7700,5700),(7700,300),(2900,300)],W,True)
    if style=='hatch':
        h=m.add_hatch(color=8,dxfattribs={'layer':'ŠRAFY STĚN'}); h.paths.add_polyline_path([P(2000,0),P(0,0),P(0,6000),P(4000,6000),P(4000,5700),P(300,5700),P(300,300),P(2000,300)],is_closed=True)
    # pricka x 3937-4062, dvere y 2000-2800
    for a,b in ((300,2000),(2800,5700)):
        pl([(3937.5,a),(4062.5,a),(4062.5,b),(3937.5,b)],'PŘÍČKY',True)
    # blok dveri: zaves v pocatku, kridlo 1 x 1
    b=d.blocks.new('DVEŘE_L'); b.add_line((0,0),(0,1)); b.add_arc((0,0),1,0,90); b.add_attdef('KÓD',(0.3,0.3),dxfattribs={'height':.2})
    r=m.add_blockref('DVEŘE_L',P(2000,300),dxfattribs={'layer':'DVEŘE','xscale':900*k,'yscale':900*k})
    r.add_auto_attribs({'KÓD':'d.01'})
    m.add_blockref('DVEŘE_L',P(4062.5,2800),dxfattribs={'layer':'DVEŘE','xscale':800*k,'yscale':-800*k,'rotation':0})
    for y in (5800,5900): m.add_line(P(4500,y),P(6000,y),dxfattribs={'layer':'OKNA'})
    m.add_text('101 KOUPELNA',height=200*k,dxfattribs={'layer':'POPIS MÍSTNOSTÍ'}).set_placement(P(1500,3000),align=A.MIDDLE_CENTER)
    m.add_mtext('{\\fArial|b1;OBÝVACÍ POKOJ}\\P21 m2',dxfattribs={'layer':'POPIS MÍSTNOSTÍ','char_height':150*k,'insert':P(5000,3500),'attachment_point':1})
    st=d.dimstyles.duplicate_entry('EZDXF','K') if 'EZDXF' in d.dimstyles else d.dimstyles.new('K')
    for a,b in ((0,2000),(2000,2900),(2900,8000)):
        x=m.add_linear_dim(base=P(0,-800),p1=P(a,0),p2=P(b,0),dimstyle='K',override={'dimtxt':150*k,'dimblk':'ARCHTICK','dimasz':100*k,'dimlfac':1/k,'dimexe':50*k,'dimexo':50*k,'dimgap':30*k,'dimdec':0},dxfattribs={'layer':'KÓTY'}); x.render()
    m.add_line(P(0,0),P(8000,6000),dxfattribs={'layer':'VYPNUTÁ'})
    d.saveas(out)
make('R2000','mm',1,'dum-mm-r2000.dxf','hatch'); make('R2018','m',.001,'dum-m-r2018.dxf','')


# elektro výkres téhož domu: posunutý počátek, stěny jako podklad, značky jako bloky
def electro(out):
    d=ezdxf.new('R2018',setup=True,units=4); m=d.modelspace(); O=(50000,20000)
    for n,c in (('STĚNY',8),('EL_ZÁSUVKY',1),('EL_OSVĚTLENÍ',3),('EL_POPIS',2),('NÁBYTEK',9)): d.layers.add(n,color=c)
    P=lambda x,y:(O[0]+x,O[1]+y)
    for pts in ([(2000,0),(0,0),(0,6000),(4500,6000),(4500,5700),(300,5700),(300,300),(2000,300)],
                [(2900,0),(8000,0),(8000,6000),(6000,6000),(6000,5700),(7700,5700),(7700,300),(2900,300)],
                [(3937.5,300),(4062.5,300),(4062.5,2000),(3937.5,2000)],[(3937.5,2800),(4062.5,2800),(4062.5,5700),(3937.5,5700)]):
        m.add_lwpolyline([P(*p) for p in pts],close=True,dxfattribs={'layer':'STĚNY'})
    # značka roste od stěny ve směru +y
    def block(name,draw,tags=()):
        b=d.blocks.new(name); draw(b)
        for i,(t,inv) in enumerate(tags): b.add_attdef(t,(150,150+i*100),dxfattribs={'height':80,'flags':1 if inv else 0})
        return b
    half=lambda b:(b.add_arc((0,125),125,180,360),b.add_line((0,0),(0,-0.01)),b.add_line((-125,125),(125,125)))
    block('ZASUVKA',half,(('VYSKA',True),('OBVOD',False)))
    block('ZASUVKA_2X',lambda b:(half(b),b.add_line((-80,160),(80,160))),(('VYSKA',True),))
    block('VYP_C6',lambda b:(b.add_circle((0,60),60),b.add_line((0,120),(120,260))),(('VYSKA',True),))
    block('SVITIDLO_A1',lambda b:(b.add_circle((0,0),150),b.add_line((-106,-106),(106,106)),b.add_line((-106,106),(106,-106))))
    block('RH',lambda b:b.add_lwpolyline([(-200,0),(200,0),(200,120),(-200,120)],close=True),(('OZNACENI',False),))
    block('ZIDLE',lambda b:b.add_lwpolyline([(0,0),(450,0),(450,450),(0,450)],close=True))
    # dynamický blok: kopie *U1 s odkazem na předlohu; svítidlo vnořené v sestavě
    dyn=d.blocks.new('SVITIDLO_NASTENNE'); dyn.add_circle((0,80),80)
    u=d.blocks.new('*U1'); u.add_circle((0,80),80); u.add_line((0,0),(0,160))
    d.appids.add('AcDbBlockRepBTag')
    u.block_record.set_xdata('AcDbBlockRepBTag',[(1070,1),(1005,dyn.block_record.dxf.handle)])
    nest=d.blocks.new('SESTAVA'); nest.add_blockref('SVITIDLO_A1',(0,0),dxfattribs={'layer':'0'})
    def put(name,x,y,rot=0,layer='EL_ZÁSUVKY',**a):
        r=m.add_blockref(name,P(x,y),dxfattribs={'layer':layer,'rotation':rot}); r.add_auto_attribs(a) if a else None
    put('ZASUVKA',1000,300,0,VYSKA='0,3',OBVOD='RP/FA1.1')
    put('ZASUVKA',300,4000,-90,VYSKA='120 cm',OBVOD='RP/FA1.2')
    put('ZASUVKA',3937.5,1000,90)            # koupelna, líc příčky vlevo
    put('ZASUVKA',4062.5,1000,-90)           # obývák, líc příčky vpravo
    put('ZASUVKA_2X',7700,3000,90,VYSKA='300')
    put('ZASUVKA_2X',7700,3000,90,VYSKA='300') # omylem dvakrát
    put('VYP_C6',3937.5,1850,90,VYSKA='1100')
    put('SVITIDLO_A1',2000,3000,0,'EL_OSVĚTLENÍ'); put('SESTAVA',5500,3000,0,'EL_OSVĚTLENÍ')
    put('*U1',5000,300,0,'EL_OSVĚTLENÍ')
    put('RH',3000,5700,180,OZNACENI='RH1')
    put('ZIDLE',6000,2000,0,'NÁBYTEK')
    # legenda vedle půdorysu
    for i,n in enumerate(('ZASUVKA','ZASUVKA_2X','VYP_C6','SVITIDLO_A1')): put(n,11000,5000-i*600,0,'EL_POPIS')
    d.saveas(out)
electro('elektro.dxf')
